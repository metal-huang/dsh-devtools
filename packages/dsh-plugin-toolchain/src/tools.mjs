// 4 个纯只读、并发安全的 DSH Agent 工具：严格遵守 DSH ToolDefinition 与 JsonSchemaNode 子集契约。
import { existsSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import {
  clientEntryPath,
  compatCheck,
  detectVersion,
  extractWarnings,
  fingerprint,
  readJson,
  runDsh,
} from 'dsh-plugin-compat'
import { runFileChecks } from 'dsh-plugin-diagnose'
import { checkNative } from 'dsh-plugin-gate-kit'
import { checkPublish } from 'dsh-plugin-publish-check'

const NULLABLE_STRING = { oneOf: [{ type: 'string' }, { type: 'null' }] }

const CHECK_ITEM_SCHEMA = (statuses) => ({
  type: 'object',
  additionalProperties: false,
  properties: {
    status: { type: 'string', enum: statuses },
    name: { type: 'string' },
    detail: { type: 'string' },
    fix: { type: 'string' },
  },
  required: ['status', 'name', 'detail', 'fix'],
})

function isPlainRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function toLosslessJson(value) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('Tool output contains non-finite number')
    return Object.is(value, -0) ? 0 : value
  }
  if (Array.isArray(value)) return value.map((item) => toLosslessJson(item))
  if (isPlainRecord(value)) {
    const out = {}
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) out[k] = toLosslessJson(v)
    }
    return out
  }
  return String(value)
}

function validateScalar(schema, value, path) {
  const t = schema.type
  if (t === 'string' && typeof value !== 'string') return `${path} must be a string`
  if (t === 'boolean' && typeof value !== 'boolean') return `${path} must be a boolean`
  if (t === 'number' && (typeof value !== 'number' || !Number.isFinite(value))) {
    return `${path} must be a finite number`
  }
  if (t === 'integer' && (!Number.isInteger(value) || !Number.isFinite(value))) {
    return `${path} must be an integer`
  }
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) {
    return `${path} must be one of: ${schema.enum.join(', ')}`
  }
  return null
}

export function validateToolArgs(schema, args) {
  const normalized = args === undefined ? {} : args
  if (!isPlainRecord(normalized)) throw new Error('arguments must be a plain object')
  const props = schema.properties || {}
  const required = schema.required || []
  const errors = []
  for (const key of required) {
    if (!Object.hasOwn(normalized, key) || normalized[key] === undefined) {
      errors.push(`missing required argument "${key}"`)
    }
  }
  for (const [key, value] of Object.entries(normalized)) {
    if (value === undefined) continue
    if (!Object.hasOwn(props, key)) {
      if (schema.additionalProperties === false) errors.push(`unknown argument "${key}"`)
      continue
    }
    const err = validateScalar(props[key], value, key)
    if (err) errors.push(err)
  }
  if (errors.length) throw new Error(`invalid arguments: ${errors.join('; ')}`)
  return normalized
}

function normalizeCheckList(list) {
  return (list || []).map((item) => ({
    status: String(item.status || 'ok'),
    name: String(item.name || ''),
    detail: String(item.detail || ''),
    fix: String(item.fix || ''),
  }))
}

function resolveDshCli(dshCli) {
  if (typeof dshCli === 'string' && dshCli.trim()) return dshCli.trim()
  return process.env.DSH_CLI || (process.platform === 'win32' ? 'dsh.cmd' : 'dsh')
}

function inferHomeForProfile(absProfileDir) {
  const parent = dirname(absProfileDir)
  return basename(parent) === 'profiles' ? dirname(parent) : null
}

function optionalTrim(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function detectOptionalDshVersion(cli) {
  if (!cli) return null
  const v = detectVersion(cli)
  return v.ok ? v.version : null
}

function collectDumpWarnings(absProfileDir, cli) {
  const inferredHome = inferHomeForProfile(absProfileDir)
  const dumpRes = runDsh(
    cli,
    ['--profile', basename(absProfileDir), '--dump-config'],
    inferredHome ? { env: { DSH_HOME: inferredHome } } : {},
  )
  const hasOut = (dumpRes.stdout || '').trim().length > 0
  if (dumpRes.status !== 0 && !hasOut) {
    const first =
      String(dumpRes.stderr || dumpRes.stdout || '')
        .split('\n')
        .find(Boolean) || 'unknown'
    return [`--dump-config unavailable: ${first.trim()}`]
  }
  return extractWarnings(dumpRes)
}

function nonProfileResult(absProfileDir, targetPlugin, profPkg, dshVersion) {
  const reason = profPkg
    ? 'Not a DSH profile directory (package.json missing dsh.profile)'
    : `Not a DSH profile directory (cannot read ${join(absProfileDir, 'package.json')})`
  return toLosslessJson({
    ok: false,
    isProfileDir: false,
    profileDir: absProfileDir,
    plugin: targetPlugin,
    issueCount: 1,
    noteCount: 0,
    issues: [reason],
    notes: [],
    checks: [
      {
        status: 'bad',
        name: 'dsh.profile',
        detail: reason,
        fix: 'Pass a valid DSH profile directory',
      },
    ],
    dshVersion,
    dumpWarnings: [],
  })
}

/** 只读诊断目标 DSH profile 目录与指定插件接线状态。 */
export function runDiagnose({ profileDir, plugin = null, dshCli = null, dump = false } = {}) {
  const absProfileDir = resolve(profileDir || '.')
  const targetPlugin = optionalTrim(plugin)
  const cli = optionalTrim(dshCli)
  const dshVersion = detectOptionalDshVersion(cli)
  const profPkg = readJson(join(absProfileDir, 'package.json'))
  if (!profPkg?.dsh?.profile) {
    return nonProfileResult(absProfileDir, targetPlugin, profPkg, dshVersion)
  }

  const res = runFileChecks(absProfileDir, { plugin: targetPlugin })
  const dumpWarnings = dump && cli ? collectDumpWarnings(absProfileDir, cli) : []
  return toLosslessJson({
    ok: res.issues.length === 0 && dumpWarnings.length === 0,
    isProfileDir: true,
    profileDir: absProfileDir,
    plugin: targetPlugin,
    issueCount: res.issues.length,
    noteCount: res.notes.length,
    issues: res.issues.map(String),
    notes: res.notes.map(String),
    checks: normalizeCheckList(res.checks),
    dshVersion,
    dumpWarnings,
  })
}

/** 只读校验插件包目录的 npm 发布与 DSH bundle 契约。 */
export function runPublishCheck({ dir, pack = false } = {}) {
  const absDir = resolve(dir || '.')
  const doPack = Boolean(pack)
  const res = checkPublish(absDir, { pack: doPack })
  return toLosslessJson({
    ok: res.errors.length === 0,
    dir: absDir,
    pack: doPack,
    errorCount: res.errors.length,
    warningCount: res.warnings.length,
    errors: res.errors.map(String),
    warnings: res.warnings.map(String),
    checks: normalizeCheckList(res.checks),
  })
}

function emptyManifest(absDir, reason) {
  return {
    dir: absDir,
    name: null,
    version: null,
    enginesDsh: null,
    enginesNode: null,
    hasBundle: false,
    patchPath: null,
    patchExists: false,
    hasClient: false,
    clientEntry: null,
    clientExists: false,
    testedOn: [],
    issues: [reason],
  }
}

function collectManifestIssues({
  hasBundle,
  patchPath,
  patchExists,
  hasClient,
  clientEntry,
  clientExists,
}) {
  const issues = []
  if (!hasBundle) issues.push('package.json missing dsh.bundle declaration')
  if (hasBundle && !patchPath) issues.push('dsh.bundle.patch is missing')
  if (patchPath && !patchExists) issues.push(`cordis patch file not found: ${patchPath}`)
  if (hasClient && !clientExists) issues.push(`client bundle entry not found: ${clientEntry}`)
  return issues
}

function extractManifestShape(absDir, pkg) {
  const dsh = pkg.dsh || {}
  const hasBundle = Boolean(dsh.bundle)
  const patchPath = typeof dsh.bundle?.patch === 'string' ? dsh.bundle.patch : null
  const patchExists = Boolean(patchPath && existsSync(join(absDir, patchPath)))
  const hasClient = Boolean(hasBundle && (dsh.client || pkg.exports?.['./client']))
  const clientEntry = hasClient ? clientEntryPath(pkg) || 'client.js' : null
  const clientExists = Boolean(clientEntry && existsSync(join(absDir, clientEntry)))
  return { hasBundle, patchPath, patchExists, hasClient, clientEntry, clientExists }
}

function inspectPluginManifest(pluginDir, dshCli) {
  const absDir = resolve(pluginDir || '.')
  const pkg = readJson(join(absDir, 'package.json'))
  if (!pkg) {
    return {
      ok: false,
      manifest: emptyManifest(absDir, `cannot read ${join(absDir, 'package.json')}`),
      version: null,
    }
  }

  const shape = extractManifestShape(absDir, pkg)
  const issues = collectManifestIssues(shape)
  return {
    ok: issues.length === 0,
    version: detectOptionalDshVersion(optionalTrim(dshCli)),
    manifest: {
      dir: absDir,
      name: optionalTrim(pkg.name),
      version: optionalTrim(pkg.version),
      enginesDsh: optionalTrim(pkg.engines?.dsh),
      enginesNode: optionalTrim(pkg.engines?.node),
      ...shape,
      testedOn: Array.isArray(pkg.dshTestedOn) ? pkg.dshTestedOn.map(String) : [],
      issues,
    },
  }
}

function compatEnvelope(fields) {
  return toLosslessJson({
    dshCli: null,
    version: null,
    verdict: null,
    signature: null,
    manifest: null,
    details: {},
    ...fields,
  })
}

function runCompatCliMode(effectiveMode, cli, profile) {
  if (effectiveMode === 'version') {
    const v = detectVersion(cli)
    return compatEnvelope({
      ok: v.ok,
      mode: 'version',
      dshCli: cli,
      version: v.version || null,
      verdict: v.ok ? 'OK' : 'UNKNOWN',
      details: { firstStderrLine: v.firstStderrLine },
    })
  }
  if (effectiveMode === 'fingerprint') {
    const fp = fingerprint({ dshCli: cli, profile })
    return compatEnvelope({
      ok: Boolean(fp.versionOk && fp.capabilities?.dumpConfig?.supported),
      mode: 'fingerprint',
      dshCli: cli,
      version: fp.version || null,
      verdict: fp.versionOk ? 'OK' : 'UNKNOWN',
      signature: fp.signature || null,
      details: { profile: fp.profile, capabilities: fp.capabilities },
    })
  }
  const res = compatCheck({ dshCli: cli, profile })
  return compatEnvelope({
    ok: Boolean(res.ok),
    mode: 'check',
    dshCli: res.dshCli,
    version: res.version || null,
    verdict: res.verdict || null,
    details: { enginesRange: res.enginesRange, testedOn: res.testedOn, selfTest: res.selfTest },
  })
}

/** 只读探测当前 DSH 版本/能力指纹或校验目标插件的 DSH 兼容 manifest。 */
export function runCompat({ mode = null, dshCli = null, profile = 'web', pluginDir = null } = {}) {
  const effectiveMode = mode || (pluginDir ? 'manifest' : 'version')
  if (effectiveMode === 'manifest') {
    const { ok, manifest, version } = inspectPluginManifest(pluginDir || '.', dshCli)
    return compatEnvelope({
      ok,
      mode: 'manifest',
      dshCli: optionalTrim(dshCli),
      version,
      verdict: ok ? 'OK' : 'INVALID_MANIFEST',
      manifest,
      details: { issues: manifest.issues },
    })
  }
  return runCompatCliMode(effectiveMode, resolveDshCli(dshCli), profile)
}

/** 只读检查目标目录 node_modules 是否存在跨 OS 原生依赖错位。 */
export function runPreflight({ dir } = {}) {
  const absDir = resolve(dir || '.')
  const hasNodeModules = existsSync(join(absDir, 'node_modules'))
  const problems = checkNative(absDir).map((p) => ({
    type: String(p.type || ''),
    pkg: String(p.pkg || ''),
    detail: String(p.detail || ''),
  }))
  return toLosslessJson({
    ok: problems.length === 0,
    dir: absDir,
    platform: process.platform,
    hasNodeModules,
    problemCount: problems.length,
    problems,
  })
}

function buildReadOnlyTool({
  name,
  description,
  parameters,
  outputSchema,
  run,
  summarize,
  present,
}) {
  return {
    name,
    description,
    parameters,
    output: {
      schema: outputSchema,
      render(_args, value) {
        return [{ type: 'text', text: `${summarize(value)}\n\n${JSON.stringify(value, null, 2)}` }]
      },
    },
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      if (exec?.signal?.aborted) {
        throw new Error(`${name}: aborted before execution`)
      }
      const valid = validateToolArgs(parameters, args)
      return run(valid)
    },
    presentCall(args) {
      try {
        return { card: 'generic', kind: 'read', ...present(isPlainRecord(args) ? args : {}) }
      } catch {
        return { card: 'generic', kind: 'read', title: name }
      }
    },
  }
}

export const TOOL_OUTPUT_SCHEMAS = Object.freeze({
  dsh_toolchain_diagnose: {
    type: 'object',
    additionalProperties: false,
    properties: {
      ok: { type: 'boolean' },
      isProfileDir: { type: 'boolean' },
      profileDir: { type: 'string' },
      plugin: NULLABLE_STRING,
      issueCount: { type: 'integer' },
      noteCount: { type: 'integer' },
      issues: { type: 'array', items: { type: 'string' } },
      notes: { type: 'array', items: { type: 'string' } },
      checks: { type: 'array', items: CHECK_ITEM_SCHEMA(['ok', 'warn', 'bad']) },
      dshVersion: NULLABLE_STRING,
      dumpWarnings: { type: 'array', items: { type: 'string' } },
    },
    required: [
      'ok',
      'isProfileDir',
      'profileDir',
      'plugin',
      'issueCount',
      'noteCount',
      'issues',
      'notes',
      'checks',
      'dshVersion',
      'dumpWarnings',
    ],
  },
  dsh_toolchain_publish_check: {
    type: 'object',
    additionalProperties: false,
    properties: {
      ok: { type: 'boolean' },
      dir: { type: 'string' },
      pack: { type: 'boolean' },
      errorCount: { type: 'integer' },
      warningCount: { type: 'integer' },
      errors: { type: 'array', items: { type: 'string' } },
      warnings: { type: 'array', items: { type: 'string' } },
      checks: { type: 'array', items: CHECK_ITEM_SCHEMA(['ok', 'warn', 'error']) },
    },
    required: ['ok', 'dir', 'pack', 'errorCount', 'warningCount', 'errors', 'warnings', 'checks'],
  },
  dsh_toolchain_compat: {
    type: 'object',
    additionalProperties: false,
    properties: {
      ok: { type: 'boolean' },
      mode: { type: 'string', enum: ['check', 'version', 'fingerprint', 'manifest'] },
      dshCli: NULLABLE_STRING,
      version: NULLABLE_STRING,
      verdict: NULLABLE_STRING,
      signature: NULLABLE_STRING,
      manifest: {
        oneOf: [
          {
            type: 'object',
            additionalProperties: false,
            properties: {
              dir: { type: 'string' },
              name: NULLABLE_STRING,
              version: NULLABLE_STRING,
              enginesDsh: NULLABLE_STRING,
              enginesNode: NULLABLE_STRING,
              hasBundle: { type: 'boolean' },
              patchPath: NULLABLE_STRING,
              patchExists: { type: 'boolean' },
              hasClient: { type: 'boolean' },
              clientEntry: NULLABLE_STRING,
              clientExists: { type: 'boolean' },
              testedOn: { type: 'array', items: { type: 'string' } },
              issues: { type: 'array', items: { type: 'string' } },
            },
            required: [
              'dir',
              'name',
              'version',
              'enginesDsh',
              'enginesNode',
              'hasBundle',
              'patchPath',
              'patchExists',
              'hasClient',
              'clientEntry',
              'clientExists',
              'testedOn',
              'issues',
            ],
          },
          { type: 'null' },
        ],
      },
      details: { type: 'object', additionalProperties: true },
    },
    required: ['ok', 'mode', 'dshCli', 'version', 'verdict', 'signature', 'manifest', 'details'],
  },
  dsh_toolchain_preflight: {
    type: 'object',
    additionalProperties: false,
    properties: {
      ok: { type: 'boolean' },
      dir: { type: 'string' },
      platform: { type: 'string' },
      hasNodeModules: { type: 'boolean' },
      problemCount: { type: 'integer' },
      problems: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            type: { type: 'string' },
            pkg: { type: 'string' },
            detail: { type: 'string' },
          },
          required: ['type', 'pkg', 'detail'],
        },
      },
    },
    required: ['ok', 'dir', 'platform', 'hasNodeModules', 'problemCount', 'problems'],
  },
})

export function createToolchainTools() {
  return [
    buildReadOnlyTool({
      name: 'dsh_toolchain_diagnose',
      description:
        'Read-only diagnosis of why a DSH plugin installed in a target DSH profile directory is not taking effect. Inspects profile dependencies, symlinks, dsh.bundle, cordis.patch.yml, client entry, and optional --dump-config warnings.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          profileDir: { type: 'string', description: 'Path to the target DSH profile directory.' },
          plugin: { type: 'string', description: 'Optional plugin package name to inspect.' },
          dshCli: { type: 'string', description: 'Optional dsh CLI command or path.' },
          dump: {
            type: 'boolean',
            description: 'Also run read-only --dump-config warning check when dshCli is provided.',
          },
        },
        required: ['profileDir'],
      },
      outputSchema: TOOL_OUTPUT_SCHEMAS.dsh_toolchain_diagnose,
      run: runDiagnose,
      summarize: (v) =>
        `Diagnose ${v.profileDir}: ${v.ok ? 'HEALTHY' : `${v.issueCount} issue(s)`}${v.noteCount ? `, ${v.noteCount} note(s)` : ''}`,
      present: (a) => ({
        title: a.plugin ? `Diagnose plugin ${a.plugin}` : 'Diagnose DSH profile',
        rawInput: a.profileDir || undefined,
      }),
    }),
    buildReadOnlyTool({
      name: 'dsh_toolchain_publish_check',
      description:
        'Read-only validation of a DSH plugin package directory against npm publish and DSH bundle contracts (metadata, bin shebangs, exports, files, cordis.patch.yml, client bundle, and optional npm pack --dry-run).',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          dir: { type: 'string', description: 'Target plugin package directory.' },
          pack: {
            type: 'boolean',
            description: 'Run npm pack --dry-run --json to verify packed tarball entries.',
          },
        },
        required: ['dir'],
      },
      outputSchema: TOOL_OUTPUT_SCHEMAS.dsh_toolchain_publish_check,
      run: runPublishCheck,
      summarize: (v) =>
        `Publish check ${v.dir}: ${v.ok ? 'PASS' : `FAIL (${v.errorCount} error(s))`}${v.warningCount ? `, ${v.warningCount} warning(s)` : ''}`,
      present: (a) => ({
        title: a.pack ? 'Check publish contract + dry pack' : 'Check publish contract',
        rawInput: a.dir || undefined,
      }),
    }),
    buildReadOnlyTool({
      name: 'dsh_toolchain_compat',
      description:
        'Read-only DSH compatibility check: inspect a plugin manifest (mode="manifest"), detect DSH CLI version (mode="version"), run compat check (mode="check"), or capture capability fingerprint (mode="fingerprint").',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          mode: {
            type: 'string',
            enum: ['check', 'version', 'fingerprint', 'manifest'],
            description:
              'Inspection mode. Defaults to "manifest" when pluginDir is provided, otherwise "version".',
          },
          pluginDir: { type: 'string', description: 'Plugin directory for mode="manifest".' },
          dshCli: { type: 'string', description: 'Optional dsh CLI command or path.' },
          profile: {
            type: 'string',
            description: 'Shipped profile template name for check/fingerprint (default: "web").',
          },
        },
      },
      outputSchema: TOOL_OUTPUT_SCHEMAS.dsh_toolchain_compat,
      run: runCompat,
      summarize: (v) =>
        `Compat (${v.mode}): ${v.ok ? 'OK' : 'FAIL'}${v.version ? ` dsh=${v.version}` : ''}${v.verdict ? ` verdict=${v.verdict}` : ''}`,
      present: (a) => ({
        title: `Check DSH compatibility (${a.mode || (a.pluginDir ? 'manifest' : 'version')})`,
        rawInput: a.pluginDir || a.dshCli || undefined,
      }),
    }),
    buildReadOnlyTool({
      name: 'dsh_toolchain_preflight',
      description:
        'Read-only cross-OS native node_modules preflight check using dsh-plugin-gate-kit to detect native optional dependencies installed by another operating system.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          dir: {
            type: 'string',
            description: 'Target repository directory containing node_modules.',
          },
        },
        required: ['dir'],
      },
      outputSchema: TOOL_OUTPUT_SCHEMAS.dsh_toolchain_preflight,
      run: runPreflight,
      summarize: (v) =>
        `Preflight ${v.dir} (${v.platform}): ${v.ok ? 'OK' : `${v.problemCount} native mismatch(es)`}`,
      present: (a) => ({
        title: 'Run cross-OS native preflight',
        rawInput: a.dir || undefined,
      }),
    }),
  ]
}

export function registerToolchainTools(ctx) {
  if (!ctx?.tools || typeof ctx.tools.register !== 'function') return []
  return createToolchainTools().map((definition) => ctx.tools.register(definition))
}
