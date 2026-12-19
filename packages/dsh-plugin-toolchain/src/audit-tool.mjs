// 第 5 个纯只读 Agent 工具（dsh_toolchain_audit_package）与安全摘要归约。
// 复用 dsh-plugin-publish-check 离线安全引擎：支持远程 npm 包无安装解包验货与本地目录体检，
// 零代码执行、严格 registry URL 校验、协作式 AbortSignal 与超时控制。
import {
  DEFAULT_NPM_REGISTRY,
  auditNpmPackage,
  checkPublish,
  inspectTransitiveInstallScripts,
} from 'dsh-plugin-publish-check'
import { readJson } from 'dsh-plugin-compat'
import { join } from 'node:path'
import { createAbortError, createTimeoutError } from './async-proc.mjs'

export const DEFAULT_AUDIT_TIMEOUT_MS = 15_000
export const MIN_AUDIT_TIMEOUT_MS = 1_000
export const MAX_AUDIT_TIMEOUT_MS = 60_000

const NULLABLE_STRING = { oneOf: [{ type: 'string' }, { type: 'null' }] }

const INSTALL_SCRIPTS_OBJECT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    preinstall: { type: 'string' },
    install: { type: 'string' },
    postinstall: { type: 'string' },
  },
}

export const SECURITY_SUMMARY_SCHEMA = {
  oneOf: [
    {
      type: 'object',
      additionalProperties: false,
      properties: {
        risk: { type: 'string', enum: ['none', 'medium', 'high'] },
        fileCount: { type: 'integer' },
        unpackedBytes: { type: 'integer' },
        nativeBinaryCount: { type: 'integer' },
        disguisedBinaryCount: { type: 'integer' },
        wasmCount: { type: 'integer' },
        scriptExecutableCount: { type: 'integer' },
        hasInstallScript: { type: 'boolean' },
        hasNodeModulesInTarball: { type: 'boolean' },
        nativeDeps: { type: 'array', items: { type: 'string' } },
        findingCount: { type: 'integer' },
      },
      required: [
        'risk',
        'fileCount',
        'unpackedBytes',
        'nativeBinaryCount',
        'disguisedBinaryCount',
        'wasmCount',
        'scriptExecutableCount',
        'hasInstallScript',
        'hasNodeModulesInTarball',
        'nativeDeps',
        'findingCount',
      ],
    },
    { type: 'null' },
  ],
}

export const AUDIT_OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    ok: { type: 'boolean' },
    target: { type: 'string' },
    mode: { type: 'string', enum: ['npm', 'dir'] },
    packageName: NULLABLE_STRING,
    version: NULLABLE_STRING,
    risk: { type: 'string', enum: ['none', 'medium', 'high'] },
    unpackedBytes: { type: 'integer' },
    fileCount: { type: 'integer' },
    nativeBinaries: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          path: { type: 'string' },
          bytes: { type: 'integer' },
          format: NULLABLE_STRING,
          ext: NULLABLE_STRING,
          byMagic: { type: 'boolean' },
          byExt: { type: 'boolean' },
          disguised: { type: 'boolean' },
        },
        required: ['path', 'bytes', 'format', 'ext', 'byMagic', 'byExt', 'disguised'],
      },
    },
    disguisedBinaries: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          path: { type: 'string' },
          bytes: { type: 'integer' },
          format: NULLABLE_STRING,
          ext: NULLABLE_STRING,
        },
        required: ['path', 'bytes', 'format', 'ext'],
      },
    },
    wasmFiles: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          path: { type: 'string' },
          bytes: { type: 'integer' },
          format: { type: 'string' },
          byMagic: { type: 'boolean' },
          byExt: { type: 'boolean' },
        },
        required: ['path', 'bytes', 'format', 'byMagic', 'byExt'],
      },
    },
    scriptExecutables: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          path: { type: 'string' },
          bytes: { type: 'integer' },
          ext: NULLABLE_STRING,
          shebang: NULLABLE_STRING,
          reason: { type: 'string' },
        },
        required: ['path', 'bytes', 'ext', 'shebang', 'reason'],
      },
    },
    installScripts: INSTALL_SCRIPTS_OBJECT_SCHEMA,
    hasNodeModulesInTarball: { type: 'boolean' },
    hasSourceMap: { type: 'boolean' },
    nativeDeps: { type: 'array', items: { type: 'string' } },
    transitiveInstallScripts: {
      oneOf: [
        {
          type: 'object',
          additionalProperties: false,
          properties: {
            checkedCount: { type: 'integer' },
            hitCount: { type: 'integer' },
            hits: {
              type: 'array',
              items: {
                type: 'object',
                additionalProperties: false,
                properties: {
                  name: { type: 'string' },
                  version: { type: 'string' },
                  depth: { type: 'integer' },
                  optional: { type: 'boolean' },
                  path: { type: 'array', items: { type: 'string' } },
                  scripts: INSTALL_SCRIPTS_OBJECT_SCHEMA,
                  implicitGyp: { type: 'boolean' },
                },
                required: [
                  'name',
                  'version',
                  'depth',
                  'optional',
                  'path',
                  'scripts',
                  'implicitGyp',
                ],
              },
            },
            truncated: { type: 'boolean' },
            errorCount: { type: 'integer' },
            errors: { type: 'array', items: { type: 'string' } },
            complete: { type: 'boolean' },
          },
          required: [
            'checkedCount',
            'hitCount',
            'hits',
            'truncated',
            'errorCount',
            'errors',
            'complete',
          ],
        },
        { type: 'null' },
      ],
    },
    publishCheck: {
      type: 'object',
      additionalProperties: false,
      properties: {
        errors: { type: 'array', items: { type: 'string' } },
        warnings: { type: 'array', items: { type: 'string' } },
      },
      required: ['errors', 'warnings'],
    },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          severity: { type: 'string', enum: ['high', 'medium', 'info'] },
          code: { type: 'string' },
          path: { type: 'string' },
          detail: { type: 'string' },
        },
        required: ['severity', 'code', 'path', 'detail'],
      },
    },
    summary: { type: 'string' },
  },
  required: [
    'ok',
    'target',
    'mode',
    'packageName',
    'version',
    'risk',
    'unpackedBytes',
    'fileCount',
    'nativeBinaries',
    'disguisedBinaries',
    'wasmFiles',
    'scriptExecutables',
    'installScripts',
    'hasNodeModulesInTarball',
    'hasSourceMap',
    'nativeDeps',
    'transitiveInstallScripts',
    'publishCheck',
    'findings',
    'summary',
  ],
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1'])

/** 校验审计外连 URL：仅允许 https:// 或本机 loopback http://（127.0.0.1/localhost），拒绝 file:// 等协议。 */
export function validateAuditRegistryUrl(rawUrl, field = 'registry') {
  if (rawUrl === undefined || rawUrl === null) return DEFAULT_NPM_REGISTRY
  const s = typeof rawUrl === 'string' ? rawUrl.trim() : ''
  if (!s) throw new Error(`invalid arguments: "${field}" must be a non-empty URL`)
  let parsed
  try {
    parsed = new URL(s)
  } catch {
    throw new Error(`invalid arguments: "${field}" is not a valid URL (${JSON.stringify(rawUrl)})`)
  }
  if (parsed.username || parsed.password) {
    throw new Error(`invalid arguments: "${field}" must not embed credentials`)
  }
  if (parsed.protocol === 'https:') {
    if (!parsed.hostname) throw new Error(`invalid arguments: "${field}" missing hostname`)
    return s.replace(/\/+$/, '')
  }
  if (parsed.protocol === 'http:' && LOOPBACK_HOSTS.has(parsed.hostname)) {
    return s.replace(/\/+$/, '')
  }
  throw new Error(
    `invalid arguments: "${field}" only allows https:// or loopback http:// (127.0.0.1/localhost), got "${parsed.protocol}"`,
  )
}

function validateAuditTimeout(timeoutMs) {
  if (timeoutMs === undefined || timeoutMs === null) return DEFAULT_AUDIT_TIMEOUT_MS
  if (
    !Number.isInteger(timeoutMs) ||
    timeoutMs < MIN_AUDIT_TIMEOUT_MS ||
    timeoutMs > MAX_AUDIT_TIMEOUT_MS
  ) {
    throw new Error(
      `invalid arguments: "timeoutMs" must be an integer between ${MIN_AUDIT_TIMEOUT_MS} and ${MAX_AUDIT_TIMEOUT_MS}`,
    )
  }
  return timeoutMs
}

function normalizeInstallScripts(raw) {
  const out = {}
  if (!raw || typeof raw !== 'object') return out
  for (const key of ['preinstall', 'install', 'postinstall']) {
    if (typeof raw[key] === 'string' && raw[key].trim()) out[key] = raw[key].trim()
  }
  return out
}

export function summarizeSecurityReport(sec) {
  if (!sec || typeof sec !== 'object') return null
  const nativeBinaries = Array.isArray(sec.nativeBinaries) ? sec.nativeBinaries : []
  return {
    risk: ['none', 'medium', 'high'].includes(sec.risk) ? sec.risk : 'none',
    fileCount: Number.isInteger(sec.fileCount) ? sec.fileCount : 0,
    unpackedBytes: Number.isInteger(sec.unpackedBytes) ? sec.unpackedBytes : 0,
    nativeBinaryCount: nativeBinaries.length,
    disguisedBinaryCount: nativeBinaries.filter((b) => Boolean(b.disguised)).length,
    wasmCount: Array.isArray(sec.wasmFiles) ? sec.wasmFiles.length : 0,
    scriptExecutableCount: Array.isArray(sec.scriptExecutables) ? sec.scriptExecutables.length : 0,
    hasInstallScript: Boolean(sec.hasInstallScript),
    hasNodeModulesInTarball: Boolean(sec.hasNodeModulesInTarball),
    nativeDeps: Array.isArray(sec.nativeDeps) ? sec.nativeDeps.map(String) : [],
    findingCount: Array.isArray(sec.findings) ? sec.findings.length : 0,
  }
}

function formatTransitiveError(err) {
  if (typeof err === 'string') return err
  if (err && typeof err === 'object') {
    const scope = err.name ? `${err.name}${err.range ? `@${err.range}` : ''}: ` : ''
    return `${scope}${err.error || err.message || JSON.stringify(err)}`
  }
  return String(err)
}

function normalizeTransitiveReport(raw) {
  if (!raw || typeof raw !== 'object') return null
  const hits = (raw.hits || []).map((h) => ({
    name: String(h.name || ''),
    version: String(h.version || ''),
    depth: Number.isInteger(h.depth) ? h.depth : 1,
    optional: Boolean(h.optional),
    path: Array.isArray(h.path) ? h.path.map(String) : [],
    scripts: normalizeInstallScripts(h.scripts),
    implicitGyp: Boolean(h.implicitGyp),
  }))
  const errors = Array.isArray(raw.errors) ? raw.errors.map(formatTransitiveError) : []
  const truncated = Boolean(raw.truncated)
  const errorCount = errors.length
  return {
    checkedCount: Number.isInteger(raw.scannedCount) ? raw.scannedCount : 0,
    hitCount: hits.length,
    hits,
    truncated,
    errorCount,
    errors,
    complete: !truncated && errorCount === 0,
  }
}

function computeCombinedRisk(baseRisk, transitive) {
  if (baseRisk === 'high') return 'high'
  if (transitive && transitive.hitCount > 0) {
    return transitive.hits.some((h) => !h.optional) ? 'high' : 'medium'
  }
  return baseRisk === 'medium' ? 'medium' : 'none'
}

const EMPTY_SECURITY_REPORT = Object.freeze({
  risk: 'none',
  unpackedBytes: 0,
  fileCount: 0,
  nativeBinaries: [],
  wasmFiles: [],
  scriptExecutables: [],
  installScripts: {},
  hasNodeModulesInTarball: false,
  hasSourceMap: false,
  nativeDeps: [],
  findings: [],
})

const toInt = (value) => (Number.isInteger(value) ? value : 0)
const toNullableStr = (value) => (value ? String(value) : null)

function normalizeNativeBinaries(items) {
  return (items || []).map((b) => ({
    path: String(b.path || ''),
    bytes: toInt(b.bytes),
    format: toNullableStr(b.format),
    ext: toNullableStr(b.ext),
    byMagic: Boolean(b.byMagic),
    byExt: Boolean(b.byExt),
    disguised: Boolean(b.disguised),
  }))
}

function normalizeWasmFiles(items) {
  return (items || []).map((w) => ({
    path: String(w.path || ''),
    bytes: toInt(w.bytes),
    format: String(w.format || 'wasm'),
    byMagic: Boolean(w.byMagic),
    byExt: Boolean(w.byExt),
  }))
}

function normalizeScriptExecutables(items) {
  return (items || []).map((s) => ({
    path: String(s.path || ''),
    bytes: toInt(s.bytes),
    ext: toNullableStr(s.ext),
    shebang: toNullableStr(s.shebang),
    reason: String(s.reason || ''),
  }))
}

function collectAuditFindings(rawFindings, transitiveInstallScripts) {
  const findings = (rawFindings || []).map((f) => ({
    severity: ['high', 'medium', 'info'].includes(f.severity) ? f.severity : 'info',
    code: String(f.code || ''),
    path: String(f.path || ''),
    detail: String(f.detail || ''),
  }))
  for (const h of transitiveInstallScripts?.hits || []) {
    findings.push({
      severity: h.optional ? 'medium' : 'high',
      code: 'transitive-install-script',
      path: h.path.join(' > '),
      detail: `${h.name}@${h.version} (${Object.keys(h.scripts).join(', ') || 'implicit gyp'})`,
    })
  }
  if (transitiveInstallScripts && !transitiveInstallScripts.complete) {
    findings.push({
      severity: 'medium',
      code: 'transitive-scan-incomplete',
      path: 'dependencies',
      detail: `truncated=${transitiveInstallScripts.truncated}, errors=${transitiveInstallScripts.errorCount}`,
    })
  }
  return findings
}

function isTransitiveScanPassing(depsTreeRequested, transitiveInstallScripts) {
  if (!depsTreeRequested) return true
  if (!transitiveInstallScripts) return false
  return transitiveInstallScripts.complete && transitiveInstallScripts.hitCount === 0
}

function buildAuditEnvelope({
  mode,
  target,
  packageName,
  version,
  publish,
  sec,
  transitiveRaw,
  depsTreeRequested = false,
}) {
  const safeSec = sec || EMPTY_SECURITY_REPORT
  const nativeBinaries = normalizeNativeBinaries(safeSec.nativeBinaries)
  const disguisedBinaries = nativeBinaries
    .filter((b) => b.disguised)
    .map(({ path, bytes, format, ext }) => ({ path, bytes, format, ext }))
  const wasmFiles = normalizeWasmFiles(safeSec.wasmFiles)
  const scriptExecutables = normalizeScriptExecutables(safeSec.scriptExecutables)
  const transitiveInstallScripts = normalizeTransitiveReport(transitiveRaw)
  const findings = collectAuditFindings(safeSec.findings, transitiveInstallScripts)
  const risk = computeCombinedRisk(safeSec.risk, transitiveInstallScripts)
  const publishCheck = {
    errors: (publish?.errors || []).map(String),
    warnings: (publish?.warnings || []).map(String),
  }
  const transitiveOk = isTransitiveScanPassing(depsTreeRequested, transitiveInstallScripts)
  const ok = risk === 'none' && publishCheck.errors.length === 0 && transitiveOk
  const packageNameStr = toNullableStr(packageName)
  const versionStr = toNullableStr(version)
  const depsSuffix =
    depsTreeRequested && (!transitiveInstallScripts || !transitiveInstallScripts.complete)
      ? ', depsTree=incomplete'
      : ''
  const summary = `Audit (${mode}) ${target}${versionStr ? `@${versionStr}` : ''}: risk=${risk}, findings=${findings.length}, publishErrors=${publishCheck.errors.length}${depsSuffix}`
  return {
    ok,
    target,
    mode,
    packageName: packageNameStr,
    version: versionStr,
    risk,
    unpackedBytes: toInt(safeSec.unpackedBytes),
    fileCount: toInt(safeSec.fileCount),
    nativeBinaries,
    disguisedBinaries,
    wasmFiles,
    scriptExecutables,
    installScripts: normalizeInstallScripts(safeSec.installScripts),
    hasNodeModulesInTarball: Boolean(safeSec.hasNodeModulesInTarball),
    hasSourceMap: Boolean(safeSec.hasSourceMap),
    nativeDeps: Array.isArray(safeSec.nativeDeps) ? safeSec.nativeDeps.map(String) : [],
    transitiveInstallScripts,
    publishCheck,
    findings,
    summary,
  }
}

function createScopedAuditFetch(baseFetch, { signal, timeoutMs, target }) {
  const controller = new AbortController()
  let timedOut = false
  const onCallerAbort = () => controller.abort(signal.reason)
  signal?.addEventListener('abort', onCallerAbort, { once: true })
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort(createTimeoutError(`audit ${target}`, timeoutMs))
  }, timeoutMs)
  timer.unref?.()

  const assertActive = () => {
    if (signal?.aborted) throw createAbortError(`audit ${target} aborted`, signal.reason)
    if (timedOut) throw createTimeoutError(`audit ${target}`, timeoutMs)
  }

  const fetchImpl = async (url, init = {}) => {
    validateAuditRegistryUrl(String(url), 'url')
    assertActive()
    const signals = [controller.signal]
    if (init.signal) signals.push(init.signal)
    const combined = signals.length === 1 ? signals[0] : AbortSignal.any(signals)
    try {
      return await baseFetch(url, { ...init, signal: combined })
    } catch (err) {
      assertActive()
      throw err
    }
  }

  const dispose = () => {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onCallerAbort)
  }

  return { fetchImpl, assertActive, dispose }
}

async function runNpmSpecAudit({
  packageSpec,
  depsTree,
  registryUrl,
  effectiveTimeout,
  signal,
  fetchImpl,
}) {
  const spec = typeof packageSpec === 'string' ? packageSpec.trim() : ''
  if (!spec) throw new Error('invalid arguments: "packageSpec" must be a non-empty npm spec')
  const scoped = createScopedAuditFetch(fetchImpl, {
    signal,
    timeoutMs: effectiveTimeout,
    target: spec,
  })
  try {
    const res = await auditNpmPackage(spec, {
      registryUrl,
      checkDepsTree: Boolean(depsTree),
      timeoutMs: effectiveTimeout,
      fetchImpl: scoped.fetchImpl,
    })
    scoped.assertActive()
    return buildAuditEnvelope({
      mode: 'npm',
      target: spec,
      packageName: res.name,
      version: res.version,
      publish: res.publish,
      sec: res.security,
      transitiveRaw: res.transitiveInstallScripts,
      depsTreeRequested: Boolean(depsTree),
    })
  } finally {
    scoped.dispose()
  }
}

async function runLocalDirAudit({
  dir,
  depsTree,
  registryUrl,
  effectiveTimeout,
  baseCwd,
  signal,
  fetchImpl,
  resolveDir,
}) {
  const resolvedDir = resolveDir(dir, { field: 'dir', baseCwd, allowDefault: false })
  const pkg = readJson(join(resolvedDir, 'package.json'))
  const publish = checkPublish(resolvedDir, { pack: false, security: true })
  let transitiveRaw = null
  if (depsTree && pkg) {
    const scoped = createScopedAuditFetch(fetchImpl, {
      signal,
      timeoutMs: effectiveTimeout,
      target: resolvedDir,
    })
    try {
      transitiveRaw = await inspectTransitiveInstallScripts(pkg, {
        registryUrl,
        timeoutMs: effectiveTimeout,
        fetchImpl: scoped.fetchImpl,
      })
      scoped.assertActive()
    } finally {
      scoped.dispose()
    }
  }
  return buildAuditEnvelope({
    mode: 'dir',
    target: resolvedDir,
    packageName: typeof pkg?.name === 'string' ? pkg.name : null,
    version: typeof pkg?.version === 'string' ? pkg.version : null,
    publish,
    sec: publish.security,
    transitiveRaw,
    depsTreeRequested: Boolean(depsTree),
  })
}

/**
 * 离线安全与发布验货：支持远程 npm spec（无安装安全解包）或本地目录（静态扫描），二选一。
 */
export async function runAuditPackage({
  packageSpec,
  dir,
  depsTree = false,
  registry,
  timeoutMs,
  baseCwd = null,
  signal,
  fetchImpl = globalThis.fetch,
  resolveDir,
} = {}) {
  if (signal?.aborted) throw createAbortError('dsh_toolchain_audit_package aborted', signal.reason)
  const hasSpec = packageSpec !== undefined
  const hasDir = dir !== undefined
  if (hasSpec === hasDir) {
    throw new Error('invalid arguments: pass exactly one of "packageSpec" or "dir"')
  }
  const effectiveTimeout = validateAuditTimeout(timeoutMs)
  const registryUrl = validateAuditRegistryUrl(registry, 'registry')

  if (hasSpec) {
    return runNpmSpecAudit({
      packageSpec,
      depsTree,
      registryUrl,
      effectiveTimeout,
      signal,
      fetchImpl,
    })
  }
  return runLocalDirAudit({
    dir,
    depsTree,
    registryUrl,
    effectiveTimeout,
    baseCwd,
    signal,
    fetchImpl,
    resolveDir,
  })
}
