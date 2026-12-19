// 5 个只读 DSH Agent 工具：严守只读边界、诚实并发分级、异步取消/超时控制与严格 DSH JSON Schema 契约。
import { existsSync } from 'node:fs'
import { basename, dirname, join, posix, win32 } from 'node:path'
import { fileURLToPath } from 'node:url'
import { clientEntryPath, compareVer, extractWarnings, readJson } from 'dsh-plugin-compat'
import { runFileChecks } from 'dsh-plugin-diagnose'
import { checkNative } from 'dsh-plugin-gate-kit'
import { checkPublish } from 'dsh-plugin-publish-check'
import {
  DEFAULT_PROC_TIMEOUT_MS,
  createAbortError,
  createTimeoutError,
  resolveExistingDshCli,
  runAsyncDsh,
} from './async-proc.mjs'
import {
  AUDIT_OUTPUT_SCHEMA,
  MAX_AUDIT_TIMEOUT_MS,
  SECURITY_SUMMARY_SCHEMA,
  runAuditPackage as runAuditPackageCore,
  summarizeSecurityReport,
  validateAuditRegistryUrl,
} from './audit-tool.mjs'
import { PLAN_TOOL_OUTPUT_SCHEMAS, buildPlanningToolDefs } from './adapters/plan-tools.mjs'

const NULLABLE_STRING = { oneOf: [{ type: 'string' }, { type: 'null' }] }
const PACK_SKIPPED_NOTE =
  'Static filesystem checks only (no npm lifecycle scripts executed). To verify tarball packing, run: npx dsh-plugin-toolchain publish-check --dir <dir> --pack'

const COMPAT_META = (() => {
  try {
    const pkgPath = fileURLToPath(new URL('../package.json', import.meta.url))
    const pkg = readJson(pkgPath) || {}
    return {
      enginesRange: typeof pkg.engines?.dsh === 'string' ? pkg.engines.dsh : '>=0.2.2-rc.5',
      testedOn: Array.isArray(pkg.dshTestedOn) ? pkg.dshTestedOn.map(String) : [],
    }
  } catch {
    return { enginesRange: '>=0.2.2-rc.5', testedOn: [] }
  }
})()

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

const MANIFEST_OBJECT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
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
}

function isPlainRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function optionalNonEmpty(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : null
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
  const errors = []
  for (const key of schema.required || []) {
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

function readWorkingDirectoryService(ctx, session) {
  try {
    const wd = typeof ctx?.get === 'function' ? ctx.get('workingDirectory') : ctx?.workingDirectory
    return typeof wd?.get === 'function' ? optionalNonEmpty(wd.get(session)) : null
  } catch {
    return null
  }
}

export function resolveSessionCwd(ctx, exec) {
  const direct = optionalNonEmpty(exec?.cwd)
  if (direct) return direct
  const session = exec?.agent?.session
  if (session) {
    return readWorkingDirectoryService(ctx, session) || optionalNonEmpty(session.cwd)
  }
  return optionalNonEmpty(exec?.agent?.cwd)
}

const WIN32_DRIVE_ABS_RE = /^[A-Za-z]:[\\/]/
const WIN32_DRIVE_REL_RE = /^[A-Za-z]:(?![\\/])/
const WIN32_UNC_RE = /^(?:\\\\|\/\/)[^\\/]+[\\/][^\\/]+/
const WIN32_ROOT_REL_RE = /^[\\/](?![\\/])/

export function isFullAbsolutePath(value, platform = process.platform) {
  if (typeof value !== 'string') return false
  const trimmed = value.trim()
  if (!trimmed) return false
  if (platform === 'win32') {
    return WIN32_DRIVE_ABS_RE.test(trimmed) || WIN32_UNC_RE.test(trimmed)
  }
  return trimmed.startsWith('/')
}

function validateBaseCwd(baseCwd, platform) {
  if (baseCwd === null || baseCwd === undefined) return null
  const trimmed = optionalNonEmpty(baseCwd)
  if (!trimmed || !isFullAbsolutePath(trimmed, platform)) {
    throw new Error(
      `invalid arguments: session cwd must be a full absolute path (got ${JSON.stringify(baseCwd)})`,
    )
  }
  return trimmed
}

function resolveExplicitDir(trimmed, { field, normalizedBase, platform }) {
  const pathMod = platform === 'win32' ? win32 : posix
  if (platform === 'win32' && WIN32_DRIVE_REL_RE.test(trimmed)) {
    throw new Error(
      `invalid arguments: "${field}" must not be a drive-relative path ("${trimmed}")`,
    )
  }
  if (isFullAbsolutePath(trimmed, platform)) return pathMod.normalize(trimmed)
  if (platform === 'win32' && WIN32_ROOT_REL_RE.test(trimmed)) {
    throw new Error(
      `invalid arguments: "${field}" must include a drive letter or UNC host on Windows ("${trimmed}")`,
    )
  }
  if (normalizedBase) return pathMod.resolve(normalizedBase, trimmed)
  throw new Error(
    `invalid arguments: "${field}" is a relative path ("${trimmed}") but no session cwd is available; pass a full absolute path`,
  )
}

export function resolveTargetDir(
  rawValue,
  { field = 'dir', baseCwd = null, allowDefault = true, platform = process.platform } = {},
) {
  const normalizedBase = validateBaseCwd(baseCwd, platform)
  if (rawValue !== undefined) {
    const trimmed = optionalNonEmpty(rawValue)
    if (!trimmed) throw new Error(`invalid arguments: "${field}" must be a non-empty path`)
    return resolveExplicitDir(trimmed, { field, normalizedBase, platform })
  }
  if (allowDefault && normalizedBase) {
    return (platform === 'win32' ? win32 : posix).normalize(normalizedBase)
  }
  throw new Error(
    `invalid arguments: "${field}" is required when no explicit path or session cwd is available`,
  )
}

function remainingBudgetMs(deadlineMs, label) {
  const left = deadlineMs - Date.now()
  if (left <= 0) throw createTimeoutError(label, 0)
  return left
}

function normalizeCheckList(list) {
  return (list || []).map((item) => ({
    status: String(item.status || 'ok'),
    name: String(item.name || ''),
    detail: String(item.detail || ''),
    fix: String(item.fix || ''),
  }))
}

function inferHomeForProfile(absProfileDir) {
  const parent = dirname(absProfileDir)
  return basename(parent) === 'profiles' ? dirname(parent) : null
}

function parseSemver(raw) {
  const m = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(String(raw || '').trim())
  if (!m) return null
  return { major: +m[1], minor: +m[2], patch: +m[3], pre: m[4] ? m[4].split('.') : [] }
}

function firstLineOf(text) {
  return String(text || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean)
}

function nonProfileDiagnoseResult({ resolvedDir, targetPlugin, profPkg, dshVersion, dump }) {
  const reason = profPkg
    ? 'Not a DSH profile directory (package.json missing dsh.profile)'
    : `Not a DSH profile directory (cannot read ${join(resolvedDir, 'package.json')})`
  const dumpStatus = dump ? 'skipped' : 'not_requested'
  const dumpReason = dump ? 'target is not a valid DSH profile directory' : null
  return toLosslessJson({
    ok: false,
    isProfileDir: false,
    resolvedDir,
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
    dumpStatus,
    dumpReason,
    dumpWarnings: [],
    summary: `Diagnose ${resolvedDir}: FAIL (not a DSH profile directory)`,
  })
}

async function probeDshVersionAsync(cli, { signal, deadlineMs }) {
  const res = await runAsyncDsh(cli, ['--version'], {
    signal,
    timeoutMs: remainingBudgetMs(deadlineMs, `${cli} --version`),
  })
  const line = firstLineOf(res.stdout)
  return {
    ok: !res.error && res.status === 0 && Boolean(line),
    version: line || null,
    stderrLine: firstLineOf(res.stderr) || (res.error ? String(res.error.message) : null),
  }
}

async function runDumpProbeAsync(resolvedDir, cliInfo, { signal, deadlineMs }) {
  if (!cliInfo.found || !cliInfo.cli) {
    return {
      dumpStatus: 'skipped',
      dumpReason: 'dsh CLI not found (pass dshCli, set DSH_CLI, or add dsh to PATH)',
      dumpWarnings: [],
    }
  }
  const inferredHome = inferHomeForProfile(resolvedDir)
  const dumpRes = await runAsyncDsh(
    cliInfo.cli,
    ['--profile', basename(resolvedDir), '--dump-config'],
    {
      env: inferredHome ? { DSH_HOME: inferredHome } : undefined,
      signal,
      timeoutMs: remainingBudgetMs(deadlineMs, `${cliInfo.cli} --dump-config`),
    },
  )
  if (dumpRes.error) {
    const detail = dumpRes.error.message || 'unknown'
    return {
      dumpStatus: 'unavailable',
      dumpReason: `--dump-config unavailable: ${detail}`,
      dumpWarnings: [`--dump-config unavailable: ${detail}`],
    }
  }
  const warnings = extractWarnings(dumpRes)
  if (dumpRes.status !== 0) {
    const detail =
      firstLineOf(dumpRes.stderr) || firstLineOf(dumpRes.stdout) || `exit code ${dumpRes.status}`
    const exitNote = `--dump-config exited with status ${dumpRes.status}: ${detail}`
    return {
      dumpStatus: 'failed',
      dumpReason: exitNote,
      dumpWarnings: warnings.length ? [exitNote, ...warnings] : [exitNote],
    }
  }
  return {
    dumpStatus: warnings.length ? 'warnings' : 'ok',
    dumpReason: warnings.length ? `${warnings.length} warning(s) from --dump-config` : null,
    dumpWarnings: warnings,
  }
}

function mergeDiagnoseResult({ resolvedDir, targetPlugin, dshVersion, fileRes, dumpOut }) {
  const checks = normalizeCheckList(fileRes.checks)
  const issues = fileRes.issues.map(String)
  const notes = fileRes.notes.map(String)
  for (const w of dumpOut.dumpWarnings) {
    issues.push(w)
    checks.push({
      status: 'bad',
      name: 'dump-config',
      detail: w,
      fix: 'Fix cordis.patch.yml / bundle wiring',
    })
  }
  if (dumpOut.dumpStatus === 'skipped' && dumpOut.dumpReason) {
    notes.push(`dump skipped: ${dumpOut.dumpReason}`)
    checks.push({
      status: 'warn',
      name: 'dump-config',
      detail: dumpOut.dumpReason,
      fix: 'Provide dshCli or set DSH_CLI',
    })
  }
  const ok = issues.length === 0
  const suffix = dumpOut.dumpStatus === 'skipped' ? ' [dump skipped]' : ''
  return toLosslessJson({
    ok,
    isProfileDir: true,
    resolvedDir,
    plugin: targetPlugin,
    issueCount: issues.length,
    noteCount: notes.length,
    issues,
    notes,
    checks,
    dshVersion,
    dumpStatus: dumpOut.dumpStatus,
    dumpReason: dumpOut.dumpReason,
    dumpWarnings: dumpOut.dumpWarnings,
    summary: `Diagnose ${resolvedDir}: ${ok ? 'HEALTHY' : `FAIL (${issues.length} issue(s))`}${suffix}`,
  })
}

async function resolveDiagnoseCliAndVersion(explicitCli, wantDump, { env, signal, deadlineMs }) {
  if (!explicitCli && !wantDump) {
    return { cliInfo: { cli: null, found: false, source: 'none' }, dshVersion: null }
  }
  const cliInfo = resolveExistingDshCli(explicitCli, { env })
  if (!cliInfo.found || !cliInfo.cli) return { cliInfo, dshVersion: null }
  const v = await probeDshVersionAsync(cliInfo.cli, { signal, deadlineMs })
  return { cliInfo, dshVersion: v.ok ? v.version : null }
}

/** 异步只读诊断目标 DSH profile 目录与插件接线；多步探测共享同一个总超时 deadline。 */
export async function runDiagnose({
  profileDir,
  plugin = null,
  dshCli = null,
  dump = false,
  baseCwd = null,
  signal,
  timeoutMs = DEFAULT_PROC_TIMEOUT_MS,
  env = process.env,
} = {}) {
  if (signal?.aborted) throw createAbortError('dsh_toolchain_diagnose aborted', signal.reason)
  const deadlineMs = Date.now() + timeoutMs
  const resolvedDir = resolveTargetDir(profileDir, {
    field: 'profileDir',
    baseCwd,
    allowDefault: false,
  })
  const targetPlugin = optionalNonEmpty(plugin)
  const wantDump = Boolean(dump)
  const explicitCli = optionalNonEmpty(dshCli)
  const { cliInfo, dshVersion } = await resolveDiagnoseCliAndVersion(explicitCli, wantDump, {
    env,
    signal,
    deadlineMs,
  })

  const profPkg = readJson(join(resolvedDir, 'package.json'))
  if (!profPkg?.dsh?.profile) {
    return nonProfileDiagnoseResult({
      resolvedDir,
      targetPlugin,
      profPkg,
      dshVersion,
      dump: wantDump,
    })
  }

  const fileRes = runFileChecks(resolvedDir, { plugin: targetPlugin })
  const dumpOut = wantDump
    ? await runDumpProbeAsync(resolvedDir, cliInfo, { signal, deadlineMs })
    : { dumpStatus: 'not_requested', dumpReason: null, dumpWarnings: [] }
  return mergeDiagnoseResult({ resolvedDir, targetPlugin, dshVersion, fileRes, dumpOut })
}

/** 校验插件包目录的 npm 发布与 DSH bundle 契约；Agent 工具固定 pack=false（纯 FS 只读），附带安全体检摘要。 */
export function runPublishCheck({ dir, pack = false, baseCwd = null } = {}) {
  const resolvedDir = resolveTargetDir(dir, { field: 'dir', baseCwd, allowDefault: true })
  const doPack = Boolean(pack)
  const res = checkPublish(resolvedDir, { pack: doPack, security: true })
  const ok = res.errors.length === 0
  const mode = doPack ? 'pack' : 'static'
  const security = summarizeSecurityReport(res.security)
  const riskPart = security ? `, risk=${security.risk}` : ''
  const summary = `Publish check (${mode}) ${resolvedDir}: ${ok ? 'PASS' : `FAIL (${res.errors.length} error(s))`}${res.warnings.length ? `, ${res.warnings.length} warning(s)` : ''}${riskPart}`
  return toLosslessJson({
    ok,
    resolvedDir,
    mode,
    packSkippedNote: doPack ? null : PACK_SKIPPED_NOTE,
    errorCount: res.errors.length,
    warningCount: res.warnings.length,
    errors: res.errors.map(String),
    warnings: res.warnings.map(String),
    checks: normalizeCheckList(res.checks),
    security,
    summary,
  })
}

/** 离线安全与发布验货（支持远程 npm 包无安装解包或本地目录静态扫描）。 */
export async function runAuditPackage(options = {}) {
  const result = await runAuditPackageCore({
    ...options,
    resolveDir: resolveTargetDir,
  })
  return toLosslessJson(result)
}

function emptyManifest(reason) {
  return {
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

export function inspectPluginManifest(resolvedDir) {
  const pkg = readJson(join(resolvedDir, 'package.json'))
  if (!pkg) {
    return emptyManifest(`cannot read ${join(resolvedDir, 'package.json')}`)
  }
  const dsh = pkg.dsh || {}
  const hasBundle = Boolean(dsh.bundle)
  const patchPath = typeof dsh.bundle?.patch === 'string' ? dsh.bundle.patch : null
  const patchExists = Boolean(patchPath && existsSync(join(resolvedDir, patchPath)))
  const hasClient = Boolean(hasBundle && (dsh.client || pkg.exports?.['./client']))
  const clientEntry = hasClient ? clientEntryPath(pkg) || 'client.js' : null
  const clientExists = Boolean(clientEntry && existsSync(join(resolvedDir, clientEntry)))
  const issues = collectManifestIssues({
    hasBundle,
    patchPath,
    patchExists,
    hasClient,
    clientEntry,
    clientExists,
  })
  return {
    name: optionalNonEmpty(pkg.name),
    version: optionalNonEmpty(pkg.version),
    enginesDsh: optionalNonEmpty(pkg.engines?.dsh),
    enginesNode: optionalNonEmpty(pkg.engines?.node),
    hasBundle,
    patchPath,
    patchExists,
    hasClient,
    clientEntry,
    clientExists,
    testedOn: Array.isArray(pkg.dshTestedOn) ? pkg.dshTestedOn.map(String) : [],
    issues,
  }
}

function evaluateRuntimeVerdict(version) {
  const current = parseSemver(version)
  if (!current) return { ok: false, verdict: 'UNKNOWN', satisfiesRange: false }
  const minStr = COMPAT_META.enginesRange.replace(/^>=?\s*/, '').trim()
  const min = parseSemver(minStr)
  const satisfiesRange = min ? compareVer(current, min) >= 0 : true
  if (!satisfiesRange) return { ok: false, verdict: 'UNSUPPORTED', satisfiesRange: false }
  if (COMPAT_META.testedOn.includes(version))
    return { ok: true, verdict: 'OK', satisfiesRange: true }
  return { ok: true, verdict: 'COMPATIBLE_UNTESTED', satisfiesRange: true }
}

async function runCompatRuntime({ dshCli, signal, timeoutMs, env }) {
  const cliInfo = resolveExistingDshCli(optionalNonEmpty(dshCli), { env })
  if (!cliInfo.found || !cliInfo.cli) {
    return toLosslessJson({
      ok: false,
      mode: 'runtime',
      verdict: 'UNAVAILABLE',
      summary: 'Compat (runtime): UNAVAILABLE — dsh CLI not found',
      dshCli: cliInfo.cli,
      cliSource: cliInfo.source,
      version: null,
      capabilities: {
        hasDumpConfig: false,
        hasDumpConfigSchema: false,
        hasPluginCommand: false,
        enginesRange: COMPAT_META.enginesRange,
        testedOn: COMPAT_META.testedOn,
        satisfiesRange: false,
      },
    })
  }
  const deadlineMs = Date.now() + timeoutMs
  const ver = await probeDshVersionAsync(cliInfo.cli, { signal, deadlineMs })
  const help = await runAsyncDsh(cliInfo.cli, ['--help'], {
    signal,
    timeoutMs: remainingBudgetMs(deadlineMs, `${cliInfo.cli} --help`),
  })
  const helpText = `${help.stdout}\n${help.stderr}`
  const { ok, verdict, satisfiesRange } = ver.ok
    ? evaluateRuntimeVerdict(ver.version)
    : { ok: false, verdict: 'UNKNOWN', satisfiesRange: false }
  return toLosslessJson({
    ok,
    mode: 'runtime',
    verdict,
    summary: `Compat (runtime): ${verdict}${ver.version ? ` (dsh ${ver.version})` : ''}`,
    dshCli: cliInfo.cli,
    cliSource: cliInfo.source,
    version: ver.version,
    capabilities: {
      hasDumpConfig: helpText.includes('--dump-config'),
      hasDumpConfigSchema: helpText.includes('--dump-config-schema'),
      hasPluginCommand: /\bplugin\b/.test(helpText),
      enginesRange: COMPAT_META.enginesRange,
      testedOn: COMPAT_META.testedOn,
      satisfiesRange,
    },
  })
}

/** 异步兼容检查：mode="manifest"（默认，纯 FS 静态）或 mode="runtime"（异步 spawn，零临时目录）。 */
export async function runCompat({
  mode = 'manifest',
  dir,
  dshCli = null,
  baseCwd = null,
  signal,
  timeoutMs = DEFAULT_PROC_TIMEOUT_MS,
  env = process.env,
} = {}) {
  if (signal?.aborted) throw createAbortError('dsh_toolchain_compat aborted', signal.reason)
  const effectiveMode = mode || 'manifest'
  if (effectiveMode === 'runtime') {
    return runCompatRuntime({ dshCli, signal, timeoutMs, env })
  }
  const resolvedDir = resolveTargetDir(dir, { field: 'dir', baseCwd, allowDefault: true })
  const manifest = inspectPluginManifest(resolvedDir)
  const ok = manifest.issues.length === 0
  const verdict = ok ? 'OK' : 'INVALID_MANIFEST'
  return toLosslessJson({
    ok,
    mode: 'manifest',
    verdict,
    summary: `Compat (manifest) ${resolvedDir}: ${verdict}${manifest.name ? ` (${manifest.name}@${manifest.version || '-'})` : ''}`,
    resolvedDir,
    manifest,
  })
}

/** 纯文件系统只读跨 OS 原生依赖预检；无 node_modules 时显式标明 skipped_no_node_modules。 */
export function runPreflight({ dir, baseCwd = null } = {}) {
  const resolvedDir = resolveTargetDir(dir, { field: 'dir', baseCwd, allowDefault: true })
  const hasNodeModules = existsSync(join(resolvedDir, 'node_modules'))
  if (!hasNodeModules) {
    return toLosslessJson({
      ok: true,
      status: 'skipped_no_node_modules',
      checked: false,
      resolvedDir,
      platform: process.platform,
      hasNodeModules: false,
      problemCount: 0,
      problems: [],
      summary: `Preflight ${resolvedDir} (${process.platform}): SKIPPED (no node_modules directory found)`,
    })
  }
  const problems = checkNative(resolvedDir).map((p) => ({
    type: String(p.type || ''),
    pkg: String(p.pkg || ''),
    detail: String(p.detail || ''),
  }))
  const ok = problems.length === 0
  return toLosslessJson({
    ok,
    status: ok ? 'ok' : 'mismatch',
    checked: true,
    resolvedDir,
    platform: process.platform,
    hasNodeModules: true,
    problemCount: problems.length,
    problems,
    summary: `Preflight ${resolvedDir} (${process.platform}): ${ok ? 'OK' : `FAIL (${problems.length} native mismatch(es))`}`,
  })
}

export const TOOL_OUTPUT_SCHEMAS = Object.freeze({
  dsh_toolchain_diagnose: {
    type: 'object',
    additionalProperties: false,
    properties: {
      ok: { type: 'boolean' },
      isProfileDir: { type: 'boolean' },
      resolvedDir: { type: 'string' },
      plugin: NULLABLE_STRING,
      issueCount: { type: 'integer' },
      noteCount: { type: 'integer' },
      issues: { type: 'array', items: { type: 'string' } },
      notes: { type: 'array', items: { type: 'string' } },
      checks: { type: 'array', items: CHECK_ITEM_SCHEMA(['ok', 'warn', 'bad']) },
      dshVersion: NULLABLE_STRING,
      dumpStatus: {
        type: 'string',
        enum: ['not_requested', 'ok', 'warnings', 'skipped', 'failed', 'unavailable'],
      },
      dumpReason: NULLABLE_STRING,
      dumpWarnings: { type: 'array', items: { type: 'string' } },
      summary: { type: 'string' },
    },
    required: [
      'ok',
      'isProfileDir',
      'resolvedDir',
      'plugin',
      'issueCount',
      'noteCount',
      'issues',
      'notes',
      'checks',
      'dshVersion',
      'dumpStatus',
      'dumpReason',
      'dumpWarnings',
      'summary',
    ],
  },
  dsh_toolchain_publish_check: {
    type: 'object',
    additionalProperties: false,
    properties: {
      ok: { type: 'boolean' },
      resolvedDir: { type: 'string' },
      mode: { type: 'string', const: 'static' },
      packSkippedNote: { type: 'string' },
      errorCount: { type: 'integer' },
      warningCount: { type: 'integer' },
      errors: { type: 'array', items: { type: 'string' } },
      warnings: { type: 'array', items: { type: 'string' } },
      checks: { type: 'array', items: CHECK_ITEM_SCHEMA(['ok', 'warn', 'error']) },
      security: SECURITY_SUMMARY_SCHEMA,
      summary: { type: 'string' },
    },
    required: [
      'ok',
      'resolvedDir',
      'mode',
      'packSkippedNote',
      'errorCount',
      'warningCount',
      'errors',
      'warnings',
      'checks',
      'security',
      'summary',
    ],
  },
  dsh_toolchain_audit_package: AUDIT_OUTPUT_SCHEMA,
  dsh_toolchain_compat: {
    oneOf: [
      {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean' },
          mode: { type: 'string', const: 'manifest' },
          verdict: { type: 'string', enum: ['OK', 'INVALID_MANIFEST'] },
          summary: { type: 'string' },
          resolvedDir: { type: 'string' },
          manifest: MANIFEST_OBJECT_SCHEMA,
        },
        required: ['ok', 'mode', 'verdict', 'summary', 'resolvedDir', 'manifest'],
      },
      {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean' },
          mode: { type: 'string', const: 'runtime' },
          verdict: {
            type: 'string',
            enum: ['OK', 'COMPATIBLE_UNTESTED', 'UNSUPPORTED', 'UNKNOWN', 'UNAVAILABLE'],
          },
          summary: { type: 'string' },
          dshCli: NULLABLE_STRING,
          cliSource: { type: 'string', enum: ['explicit', 'env', 'path', 'none'] },
          version: NULLABLE_STRING,
          capabilities: {
            type: 'object',
            additionalProperties: false,
            properties: {
              hasDumpConfig: { type: 'boolean' },
              hasDumpConfigSchema: { type: 'boolean' },
              hasPluginCommand: { type: 'boolean' },
              enginesRange: { type: 'string' },
              testedOn: { type: 'array', items: { type: 'string' } },
              satisfiesRange: { type: 'boolean' },
            },
            required: [
              'hasDumpConfig',
              'hasDumpConfigSchema',
              'hasPluginCommand',
              'enginesRange',
              'testedOn',
              'satisfiesRange',
            ],
          },
        },
        required: [
          'ok',
          'mode',
          'verdict',
          'summary',
          'dshCli',
          'cliSource',
          'version',
          'capabilities',
        ],
      },
    ],
  },
  dsh_toolchain_preflight: {
    type: 'object',
    additionalProperties: false,
    properties: {
      ok: { type: 'boolean' },
      status: { type: 'string', enum: ['ok', 'mismatch', 'skipped_no_node_modules'] },
      checked: { type: 'boolean' },
      resolvedDir: { type: 'string' },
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
      summary: { type: 'string' },
    },
    required: [
      'ok',
      'status',
      'checked',
      'resolvedDir',
      'platform',
      'hasNodeModules',
      'problemCount',
      'problems',
      'summary',
    ],
  },
  ...PLAN_TOOL_OUTPUT_SCHEMAS,
})

function buildTool(spec) {
  const {
    name,
    description,
    parameters,
    outputSchema,
    isConcurrencySafe,
    timeoutMs,
    run,
    present,
  } = spec
  return {
    name,
    description,
    parameters,
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    output: {
      schema: outputSchema,
      render(_args, value) {
        return [{ type: 'text', text: `${value.summary}\n\n${JSON.stringify(value, null, 2)}` }]
      },
    },
    isConcurrencySafe,
    async execute(args, exec) {
      if (exec?.signal?.aborted)
        throw createAbortError(`${name}: aborted before execution`, exec.signal.reason)
      const valid = validateToolArgs(parameters, args)
      return run(valid, exec)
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

export function createToolchainTools(ctx = null) {
  return [
    buildTool({
      name: 'dsh_toolchain_diagnose',
      description:
        'Read-only diagnosis of why a DSH plugin installed in a target DSH profile directory is not taking effect. Inspects profile dependencies, links, dsh.bundle, cordis.patch.yml, client entry, and optional async --dump-config warnings (15s timeout, cancellable via signal).',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          profileDir: {
            type: 'string',
            description: 'Non-empty path to the target DSH profile directory.',
          },
          plugin: { type: 'string', description: 'Optional plugin package name to inspect.' },
          dshCli: { type: 'string', description: 'Optional dsh CLI command or path.' },
          dump: {
            type: 'boolean',
            description: 'Also run async read-only `dsh --dump-config` (default false).',
          },
        },
        required: ['profileDir'],
      },
      outputSchema: TOOL_OUTPUT_SCHEMAS.dsh_toolchain_diagnose,
      timeoutMs: DEFAULT_PROC_TIMEOUT_MS,
      isConcurrencySafe: (args) => !args?.dump && !optionalNonEmpty(args?.dshCli),
      run: (args, exec) =>
        runDiagnose({
          ...args,
          baseCwd: resolveSessionCwd(ctx, exec),
          signal: exec?.signal,
          timeoutMs: DEFAULT_PROC_TIMEOUT_MS,
        }),
      present: (a) => ({
        title: a.plugin ? `Diagnose plugin ${a.plugin}` : 'Diagnose DSH profile',
        rawInput: a.profileDir || undefined,
      }),
    }),
    buildTool({
      name: 'dsh_toolchain_publish_check',
      description:
        'Pure filesystem static read-only validation of a DSH plugin directory against npm publish and DSH bundle contracts (metadata, bin shebangs, exports, files, cordis.patch.yml, client bundle). Never executes npm lifecycle scripts; use CLI `--pack` in a terminal for tarball dry-run.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          dir: {
            type: 'string',
            description:
              'Target plugin package directory (defaults to session cwd when available).',
          },
        },
      },
      outputSchema: TOOL_OUTPUT_SCHEMAS.dsh_toolchain_publish_check,
      isConcurrencySafe: () => true,
      run: (args, exec) =>
        runPublishCheck({
          dir: args.dir,
          pack: false,
          baseCwd: resolveSessionCwd(ctx, exec),
        }),
      present: (a) => ({
        title: 'Static publish contract check',
        rawInput: a.dir || undefined,
      }),
    }),
    buildTool({
      name: 'dsh_toolchain_compat',
      description:
        'Read-only DSH compatibility check. mode="manifest" (default, pure FS, concurrency-safe) validates a plugin package manifest; mode="runtime" asynchronously probes `dsh --version` and CLI capabilities with cancellation and 15s timeout without creating temp directories.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          mode: {
            type: 'string',
            enum: ['manifest', 'runtime'],
            description:
              'Inspection mode: "manifest" (default, pure FS) or "runtime" (async CLI probe).',
          },
          dir: {
            type: 'string',
            description:
              'Plugin package directory for mode="manifest" (defaults to session cwd when available).',
          },
          dshCli: {
            type: 'string',
            description: 'Optional dsh CLI command or path for mode="runtime".',
          },
        },
      },
      outputSchema: TOOL_OUTPUT_SCHEMAS.dsh_toolchain_compat,
      timeoutMs: DEFAULT_PROC_TIMEOUT_MS,
      isConcurrencySafe: (args) => (args?.mode ?? 'manifest') === 'manifest',
      run: (args, exec) =>
        runCompat({
          mode: args.mode || 'manifest',
          dir: args.dir,
          dshCli: args.dshCli,
          baseCwd: resolveSessionCwd(ctx, exec),
          signal: exec?.signal,
          timeoutMs: DEFAULT_PROC_TIMEOUT_MS,
        }),
      present: (a) => ({
        title: `Check DSH compatibility (${a.mode || 'manifest'})`,
        rawInput: a.dir || a.dshCli || undefined,
      }),
    }),
    buildTool({
      name: 'dsh_toolchain_preflight',
      description:
        'Pure filesystem read-only cross-OS native node_modules preflight check using dsh-plugin-gate-kit. Reports status="skipped_no_node_modules" with checked=false when node_modules is absent.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          dir: {
            type: 'string',
            description:
              'Target directory containing node_modules (defaults to session cwd when available).',
          },
        },
      },
      outputSchema: TOOL_OUTPUT_SCHEMAS.dsh_toolchain_preflight,
      isConcurrencySafe: () => true,
      run: (args, exec) =>
        runPreflight({
          dir: args.dir,
          baseCwd: resolveSessionCwd(ctx, exec),
        }),
      present: (a) => ({
        title: 'Run cross-OS native preflight',
        rawInput: a.dir || undefined,
      }),
    }),
    buildTool({
      name: 'dsh_toolchain_audit_package',
      description:
        'Read-only offline security and publish audit for a remote npm package (safe zero-execution tarball extraction) or a local plugin directory. Detects native binaries (including disguised magic bytes), script executables, wasm, install lifecycle scripts, bundled node_modules, native deps, and optional static transitive install-script trees.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          packageSpec: {
            type: 'string',
            description:
              'Remote npm package spec (e.g. "dsh-ops" or "@scope/pkg@1.2.3"). Mutually exclusive with dir.',
          },
          dir: {
            type: 'string',
            description: 'Local plugin directory to audit. Mutually exclusive with packageSpec.',
          },
          depsTree: {
            type: 'boolean',
            description:
              'Recursively inspect transitive preinstall/install/postinstall hooks via static packument GETs (default false).',
          },
          registry: {
            type: 'string',
            description:
              'Optional npm registry URL (https:// or loopback http://127.0.0.1|localhost only; defaults to https://registry.npmjs.org).',
          },
          timeoutMs: {
            type: 'integer',
            description: 'Request timeout budget in milliseconds (1000..60000, default 15000).',
          },
        },
      },
      outputSchema: TOOL_OUTPUT_SCHEMAS.dsh_toolchain_audit_package,
      timeoutMs: MAX_AUDIT_TIMEOUT_MS,
      isConcurrencySafe: () => true,
      run: (args, exec) =>
        runAuditPackage({
          packageSpec: args.packageSpec,
          dir: args.dir,
          depsTree: Boolean(args.depsTree),
          registry: args.registry,
          timeoutMs: args.timeoutMs,
          baseCwd: resolveSessionCwd(ctx, exec),
          signal: exec?.signal,
        }),
      present: (a) => ({
        title: a.packageSpec ? `Audit npm package ${a.packageSpec}` : 'Audit local plugin package',
        rawInput: a.packageSpec || a.dir || undefined,
      }),
    }),
    ...buildPlanningToolDefs({ ctx, buildToolDef: buildTool, resolveSessionCwd }),
  ]
}

/** 事务式注册 5 个工具：中途抛错逆序回滚；聚合卸载函数逐个隔离异常并在全部清理后汇总抛出。 */
export function registerToolchainTools(ctx) {
  if (!ctx?.tools || typeof ctx.tools.register !== 'function') return () => {}
  const disposers = []
  try {
    for (const definition of createToolchainTools(ctx)) {
      const dispose = ctx.tools.register(definition)
      if (typeof dispose === 'function') disposers.push(dispose)
    }
  } catch (error) {
    for (let i = disposers.length - 1; i >= 0; i -= 1) {
      try {
        disposers[i]()
      } catch {}
    }
    throw error
  }
  let disposed = false
  return () => {
    if (disposed) return
    disposed = true
    const errors = []
    for (let i = disposers.length - 1; i >= 0; i -= 1) {
      try {
        disposers[i]()
      } catch (error) {
        errors.push(error)
      }
    }
    if (errors.length === 1) throw errors[0]
    if (errors.length > 1) {
      throw new AggregateError(errors, `Failed to dispose ${errors.length} toolchain tool(s)`)
    }
  }
}

export function readCompatPackageMeta() {
  return { ...COMPAT_META, testedOn: [...COMPAT_META.testedOn] }
}

export { validateAuditRegistryUrl }
