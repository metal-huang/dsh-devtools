// 离线安全与夹带体检：二进制魔数、脚本型可执行文件、安装钩子、重型/原生依赖、
// 传递依赖安装钩子纯静态树扫描，以及无安装 npm 包安全解包验货。
import {
  closeSync,
  existsSync,
  fstatSync,
  lstatSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  rmSync,
  statSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { resolveVersionFromPackument } from './semver-lite.mjs'
import { extractTarballSafe } from './tar-safe.mjs'

export { extractTarballSafe } from './tar-safe.mjs'
export { resolveVersionFromPackument, satisfiesSemver } from './semver-lite.mjs'

export const DEFAULT_NPM_REGISTRY = 'https://registry.npmjs.org'

const MACHO_MAGICS = new Set([
  0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe, 0xbebafeca,
])

const NATIVE_BINARY_EXTS = new Set(['.exe', '.dll', '.node', '.so', '.dylib', '.msi'])
const SCRIPT_EXEC_EXTS = new Set(['.ps1', '.bat', '.cmd', '.vbs', '.sh'])
const NODE_SHEBANG_RE = /^#!\s*(?:\/usr\/bin\/env\s+(?:-[A-Za-z]+\s+)*|\/[^\s]*\/)?node(?:\s|$)/
const INSTALL_SCRIPT_KEYS = ['preinstall', 'install', 'postinstall']
const NATIVE_SCRIPT_TRIGGER_RE = /\b(node-gyp|node-pty|prebuild-install|cmake-js|gyp)\b/i

export const HIGH_RISK_NATIVE_DEPS = new Set([
  'node-gyp',
  'node-pty',
  'better-sqlite3',
  'sqlite3',
  'sharp',
  'canvas',
  'robotjs',
  'ffi-napi',
  'ref-napi',
  'keytar',
  'usb',
  'serialport',
  're2',
  'cmake-js',
  'prebuild-install',
  'bindings',
  'node-addon-api',
  '@nut-tree/nut-js',
  '@nut-tree-fork/nut-js',
])

export const MEDIUM_RISK_EXACT_DEPS = new Set([
  'esbuild',
  'sqlite-vec',
  '@huggingface/tokenizers',
  '@electron/get',
  'playwright',
  'puppeteer',
  '@parcel/watcher',
  'fsevents',
  'onnxruntime-node',
  '@xenova/transformers',
  'electron',
])

export const MEDIUM_RISK_PREFIX_DEPS = ['@swc/', '@node-rs/']

const AUDIT_TMP_PREFIX = 'dsh-audit-tarball-'

function matchPeHeader(fd, head, bytesRead, fileSize) {
  if (bytesRead < 64 || head[0] !== 0x4d || head[1] !== 0x5a) return null
  const peOffset = head.readUInt32LE(0x3c)
  if (peOffset < 0x40 || peOffset + 4 > fileSize) return null
  let sig
  if (peOffset + 4 <= bytesRead) {
    sig = head.subarray(peOffset, peOffset + 4)
  } else {
    sig = Buffer.alloc(4)
    if (readSync(fd, sig, 0, 4, peOffset) < 4) return null
  }
  if (sig[0] === 0x50 && sig[1] === 0x45 && sig[2] === 0x00 && sig[3] === 0x00) {
    return { format: 'pe', kind: 'native-binary', detail: 'Windows PE (MZ + PE\\0\\0)' }
  }
  return null
}

function matchOtherMagic(filePath, head, bytesRead) {
  if (head[0] === 0x7f && head[1] === 0x45 && head[2] === 0x4c && head[3] === 0x46) {
    return { format: 'elf', kind: 'native-binary', detail: 'Linux ELF' }
  }
  if (head[0] === 0x00 && head[1] === 0x61 && head[2] === 0x73 && head[3] === 0x6d) {
    return { format: 'wasm', kind: 'wasm', detail: 'WebAssembly (\\0asm)' }
  }
  const u32 = head.readUInt32BE(0)
  if (!MACHO_MAGICS.has(u32)) return null
  if (
    u32 === 0xcafebabe &&
    extname(filePath).toLowerCase() === '.class' &&
    bytesRead >= 8 &&
    head.readUInt16BE(6) >= 45
  ) {
    return null
  }
  return { format: 'mach-o', kind: 'native-binary', detail: 'macOS Mach-O' }
}

/**
 * 只读文件前部字节识别二进制魔数（不执行）。
 * 支持 Windows PE（MZ + e_lfanew -> PE\0\0）、Linux ELF、macOS Mach-O、WebAssembly（单独归类 wasm）。
 */
export function inspectFileMagic(filePath) {
  let fd
  try {
    fd = openSync(filePath, 'r')
    const st = fstatSync(fd)
    if (!st.isFile() || st.size < 4) return null
    const head = Buffer.alloc(Math.min(512, st.size))
    const bytesRead = readSync(fd, head, 0, head.length, 0)
    if (bytesRead < 4) return null
    return matchPeHeader(fd, head, bytesRead, st.size) || matchOtherMagic(filePath, head, bytesRead)
  } catch {
    return null
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd)
      } catch {}
    }
  }
}

function readShebangLine(filePath) {
  let fd
  try {
    fd = openSync(filePath, 'r')
    const buf = Buffer.alloc(256)
    const n = readSync(fd, buf, 0, buf.length, 0)
    if (n < 2 || buf[0] !== 0x23 || buf[1] !== 0x21) return null
    const line = buf.subarray(0, n).toString('utf8').split(/\r?\n/, 1)[0].trim()
    return line.startsWith('#!') ? line : null
  } catch {
    return null
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd)
      } catch {}
    }
  }
}

function collectWalkFiles(dir, skipDevDirs, prefix = '', acc = []) {
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return acc
  }
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue
    if (
      skipDevDirs &&
      entry.isDirectory() &&
      (entry.name === 'node_modules' || entry.name === '.git')
    ) {
      continue
    }
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name
    const abs = join(dir, entry.name)
    if (entry.isDirectory()) {
      collectWalkFiles(abs, skipDevDirs, rel, acc)
    } else if (entry.isFile()) {
      try {
        acc.push({ rel, abs, size: statSync(abs).size })
      } catch {}
    }
  }
  return acc
}

function collectPackedFiles(dir, packedPaths) {
  const files = []
  const seen = new Set()
  for (const raw of packedPaths) {
    const rel = String(raw).replace(/^\.\//, '').replace(/\\/g, '/')
    if (!rel || seen.has(rel)) continue
    seen.add(rel)
    const abs = join(dir, rel)
    try {
      const st = lstatSync(abs)
      if (st.isFile()) files.push({ rel, abs, size: st.size })
    } catch {}
  }
  return files
}

function recordScriptExecutable(file, ext, acc) {
  const extHit = SCRIPT_EXEC_EXTS.has(ext)
  const shebang = readShebangLine(file.abs)
  const nonNodeShebang = Boolean(shebang && !NODE_SHEBANG_RE.test(shebang))
  if (!extHit && !nonNodeShebang) return
  const reason = extHit && nonNodeShebang ? 'extension+shebang' : extHit ? 'extension' : 'shebang'
  acc.scriptExecutables.push({
    path: file.rel,
    bytes: file.size,
    ext: ext || null,
    shebang: nonNodeShebang ? shebang : null,
    reason,
  })
}

function scanSingleFile(file, acc) {
  const ext = extname(file.rel).toLowerCase()
  const magic = inspectFileMagic(file.abs)
  if (magic?.kind === 'wasm' || ext === '.wasm') {
    acc.wasmFiles.push({
      path: file.rel,
      bytes: file.size,
      format: 'wasm',
      byMagic: magic?.kind === 'wasm',
      byExt: ext === '.wasm',
    })
    return
  }
  const byMagic = magic?.kind === 'native-binary'
  const byExt = NATIVE_BINARY_EXTS.has(ext)
  if (byMagic || byExt) {
    acc.nativeBinaries.push({
      path: file.rel,
      bytes: file.size,
      format: magic?.format || null,
      ext: ext || null,
      byMagic,
      byExt,
      disguised: byMagic && !byExt,
    })
    return
  }
  recordScriptExecutable(file, ext, acc)
}

function analyzePackageMeta(pkg) {
  const scripts = pkg?.scripts || {}
  const installScripts = {}
  const lifecycleScripts = {}
  for (const key of INSTALL_SCRIPT_KEYS) {
    if (typeof scripts[key] === 'string' && scripts[key].trim()) {
      installScripts[key] = scripts[key].trim()
      lifecycleScripts[key] = scripts[key].trim()
    }
  }
  const prepareScript =
    typeof scripts.prepare === 'string' && scripts.prepare.trim() ? scripts.prepare.trim() : null
  if (prepareScript) lifecycleScripts.prepare = prepareScript

  const hasInstallScript = Object.keys(installScripts).length > 0
  const hasNativeScriptRef = NATIVE_SCRIPT_TRIGGER_RE.test(
    Object.values(lifecycleScripts).join(' '),
  )

  const allDeps = [
    ...new Set([
      ...Object.keys(pkg?.dependencies || {}),
      ...Object.keys(pkg?.optionalDependencies || {}),
    ]),
  ]
  const highRiskDeps = allDeps.filter((d) => HIGH_RISK_NATIVE_DEPS.has(d))
  const mediumRiskDeps = allDeps.filter(
    (d) =>
      !HIGH_RISK_NATIVE_DEPS.has(d) &&
      (MEDIUM_RISK_EXACT_DEPS.has(d) || MEDIUM_RISK_PREFIX_DEPS.some((p) => d.startsWith(p))),
  )
  return {
    installScripts,
    prepareScript,
    lifecycleScripts,
    hasInstallScript,
    hasNativeScriptRef,
    highRiskDeps,
    mediumRiskDeps,
    nativeDeps: [...highRiskDeps, ...mediumRiskDeps],
  }
}

function buildFileFindings(scan, isTarballScope) {
  const findings = []
  for (const b of scan.nativeBinaries) {
    findings.push({
      severity: 'high',
      code: b.disguised ? 'disguised-native-binary' : 'native-binary',
      path: b.path,
      detail: b.disguised
        ? `无原生后缀/改后缀的魔数命中 (${b.format})`
        : `${b.format || b.ext || 'binary'} (${b.bytes}B)`,
    })
  }
  for (const s of scan.scriptExecutables) {
    findings.push({
      severity: 'medium',
      code: 'script-executable',
      path: s.path,
      detail: s.shebang ? `${s.reason}: ${s.shebang}` : `${s.reason} (${s.ext})`,
    })
  }
  for (const w of scan.wasmFiles) {
    findings.push({
      severity: 'info',
      code: 'wasm-module',
      path: w.path,
      detail: `WebAssembly (${w.bytes}B)`,
    })
  }
  if (isTarballScope && scan.hasNodeModulesInTarball) {
    findings.push({
      severity: 'high',
      code: 'bundled-node-modules',
      path: 'node_modules/',
      detail: 'tarball 直接夹带 node_modules/',
    })
  }
  if (isTarballScope && scan.hasSourceMap) {
    findings.push({
      severity: 'info',
      code: 'source-map-included',
      path: '*.map',
      detail: 'tarball 包含 sourcemap (.map)',
    })
  }
  return findings
}

function buildMetaFindings(meta) {
  const findings = []
  for (const [k, v] of Object.entries(meta.installScripts)) {
    findings.push({
      severity: 'high',
      code: 'install-script',
      path: `package.json#scripts.${k}`,
      detail: v,
    })
  }
  if (meta.hasNativeScriptRef) {
    findings.push({
      severity: 'high',
      code: 'native-build-trigger',
      path: 'package.json#scripts',
      detail: '检测到原生编译/预编译脚本触发器',
    })
  }
  if (meta.prepareScript && !meta.hasNativeScriptRef) {
    findings.push({
      severity: 'info',
      code: 'prepare-script',
      path: 'package.json#scripts.prepare',
      detail: meta.prepareScript,
    })
  }
  for (const d of meta.highRiskDeps) {
    findings.push({
      severity: 'high',
      code: 'high-risk-native-dep',
      path: d,
      detail: '高危原生/编译依赖',
    })
  }
  for (const d of meta.mediumRiskDeps) {
    findings.push({
      severity: 'medium',
      code: 'medium-risk-native-dep',
      path: d,
      detail: '重型/原生预编译依赖',
    })
  }
  return findings
}

function buildFindings(scan, meta, isTarballScope) {
  return [...buildFileFindings(scan, isTarballScope), ...buildMetaFindings(meta)]
}

function computeRiskLevel(scan, meta, isTarballScope) {
  if (
    meta.hasInstallScript ||
    meta.hasNativeScriptRef ||
    meta.highRiskDeps.length > 0 ||
    scan.nativeBinaries.length > 0 ||
    (isTarballScope && scan.hasNodeModulesInTarball)
  ) {
    return 'high'
  }
  if (scan.scriptExecutables.length > 0 || meta.mediumRiskDeps.length > 0) {
    return 'medium'
  }
  return 'none'
}

/**
 * 对本地包目录或已解包 tarball 执行离线安全与夹带体检（不执行任何包内代码）。
 */
export function inspectPackageSecurity(
  dir,
  { isExtractedTarball = false, packedPaths = null } = {},
) {
  const isTarballScope = Boolean(isExtractedTarball || Array.isArray(packedPaths))
  let pkg = null
  try {
    pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  } catch {}

  const files = Array.isArray(packedPaths)
    ? collectPackedFiles(dir, packedPaths)
    : collectWalkFiles(dir, !isExtractedTarball)

  const scan = {
    nativeBinaries: [],
    wasmFiles: [],
    scriptExecutables: [],
    hasNodeModulesInTarball: false,
    hasSourceMap: false,
  }
  let unpackedBytes = 0
  for (const f of files) {
    unpackedBytes += f.size
    if (isTarballScope && f.rel.endsWith('.map')) scan.hasSourceMap = true
    if (isTarballScope && (f.rel === 'node_modules' || f.rel.startsWith('node_modules/'))) {
      scan.hasNodeModulesInTarball = true
    }
    scanSingleFile(f, scan)
  }

  const largestFiles = [...files]
    .sort((a, b) => b.size - a.size)
    .slice(0, 3)
    .map((f) => ({ path: f.rel, bytes: f.size }))
  const meta = analyzePackageMeta(pkg)
  const findings = buildFindings(scan, meta, isTarballScope)
  const risk = computeRiskLevel(scan, meta, isTarballScope)

  return {
    risk,
    isTarballScope,
    fileCount: files.length,
    unpackedBytes,
    largestFiles,
    hasNodeModulesInTarball: scan.hasNodeModulesInTarball,
    hasSourceMap: scan.hasSourceMap,
    nativeBinaries: scan.nativeBinaries,
    wasmFiles: scan.wasmFiles,
    scriptExecutables: scan.scriptExecutables,
    installScripts: meta.installScripts,
    prepareScript: meta.prepareScript,
    lifecycleScripts: meta.lifecycleScripts,
    hasInstallScript: meta.hasInstallScript,
    hasNativeScriptRef: meta.hasNativeScriptRef,
    highRiskDeps: meta.highRiskDeps,
    mediumRiskDeps: meta.mediumRiskDeps,
    nativeDeps: meta.nativeDeps,
    findings,
  }
}

export function parseNpmSpec(spec) {
  const s = String(spec || '').trim()
  if (!s || /\s/.test(s)) throw new Error(`非法 npm spec: ${JSON.stringify(spec)}`)
  if (s.startsWith('@')) {
    const at = s.indexOf('@', 1)
    if (at < 0) return { name: s, range: 'latest' }
    return { name: s.slice(0, at), range: s.slice(at + 1) || 'latest' }
  }
  const at = s.indexOf('@')
  if (at < 0) return { name: s, range: 'latest' }
  return { name: s.slice(0, at), range: s.slice(at + 1) || 'latest' }
}

function encodePkgName(name) {
  return name.startsWith('@') ? '@' + encodeURIComponent(name.slice(1)) : encodeURIComponent(name)
}

function normalizeDepEntry(depName, rawRange) {
  const s = String(rawRange || '').trim()
  if (s.startsWith('npm:')) {
    try {
      const parsed = parseNpmSpec(s.slice(4))
      return { name: parsed.name, range: parsed.range }
    } catch {
      return null
    }
  }
  if (/^(file:|link:|workspace:|git\+|git:|github:|https?:)/i.test(s)) return null
  return { name: depName, range: s || '*' }
}

function extractInstallScriptsFromObj(scripts) {
  const out = {}
  if (!scripts || typeof scripts !== 'object') return out
  for (const key of INSTALL_SCRIPT_KEYS) {
    if (typeof scripts[key] === 'string' && scripts[key].trim()) out[key] = scripts[key].trim()
  }
  return out
}

async function fetchJsonWithTimeout(fetchImpl, url, accept, timeoutMs) {
  const res = await fetchImpl(url, {
    headers: { accept, 'user-agent': 'dsh-plugin-publish-check' },
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`)
  return res.json()
}

async function resolveInstallScriptDetail(verObj, depName, version, ctx) {
  const direct = extractInstallScriptsFromObj(verObj?.scripts)
  if (Object.keys(direct).length > 0) return { hit: true, scripts: direct, implicitGyp: false }
  if (!verObj?.hasInstallScript) return { hit: false, scripts: {}, implicitGyp: false }

  // 精简 packument 不携带 scripts 内容，命中有安装脚本时再查单版本元数据补全脚本正文。
  const url = `${ctx.baseUrl}/${encodePkgName(depName)}/${encodeURIComponent(version)}`
  try {
    const full = await fetchJsonWithTimeout(ctx.fetchImpl, url, 'application/json', ctx.timeoutMs)
    const scripts = extractInstallScriptsFromObj(full?.scripts)
    return { hit: true, scripts, implicitGyp: Object.keys(scripts).length === 0 }
  } catch {
    return { hit: true, scripts: {}, implicitGyp: false }
  }
}

function collectDepthBoundaryEdges(verObj, parentPath, state) {
  const groups = [verObj?.dependencies || {}, verObj?.optionalDependencies || {}]
  for (const map of groups) {
    for (const [depName, rawRange] of Object.entries(map)) {
      const norm = normalizeDepEntry(depName, rawRange)
      if (!norm || parentPath.includes(norm.name)) continue
      state.depthBoundaryEdges.add(`${norm.name}::${norm.range}`)
    }
  }
}

function enqueueDeps(verObj, parentPath, nextDepth, parentOptional, state) {
  const groups = [
    [verObj?.dependencies || {}, false],
    [verObj?.optionalDependencies || {}, true],
  ]
  for (const [map, isOpt] of groups) {
    for (const [depName, rawRange] of Object.entries(map)) {
      const norm = normalizeDepEntry(depName, rawRange)
      if (!norm || parentPath.includes(norm.name)) continue
      const edgeKey = `${norm.name}::${norm.range}`
      if (state.seenEdges.has(edgeKey)) continue
      state.seenEdges.add(edgeKey)
      state.nextQueue.push({
        name: norm.name,
        range: norm.range,
        depth: nextDepth,
        optional: parentOptional || isOpt,
        path: [...parentPath, norm.name],
      })
    }
  }
}

async function getPackument(name, ctx, cache) {
  if (!cache.has(name)) {
    const url = `${ctx.baseUrl}/${encodePkgName(name)}`
    const promise = fetchJsonWithTimeout(
      ctx.fetchImpl,
      url,
      'application/vnd.npm.install-v1+json',
      ctx.timeoutMs,
    )
    cache.set(name, promise)
  }
  return cache.get(name)
}

async function processQueueItem(item, ctx, state) {
  if (state.visited.size >= state.maxPackages) {
    state.truncated = true
    return
  }
  let doc
  try {
    doc = await getPackument(item.name, ctx, state.packumentCache)
  } catch (err) {
    state.errors.push({ name: item.name, range: item.range, error: String(err.message || err) })
    return
  }
  const version = resolveVersionFromPackument(doc, item.range)
  if (!version || !doc.versions?.[version]) {
    state.errors.push({ name: item.name, range: item.range, error: `无匹配版本: ${item.range}` })
    return
  }
  const pkgKey = `${item.name}@${version}`
  if (state.visited.has(pkgKey)) return
  if (state.visited.size >= state.maxPackages) {
    state.truncated = true
    return
  }
  state.visited.add(pkgKey)
  if (item.depth > state.maxDepthReached) state.maxDepthReached = item.depth

  const verObj = doc.versions[version]
  const detail = await resolveInstallScriptDetail(verObj, item.name, version, ctx)
  if (detail.hit) {
    state.hits.push({
      name: item.name,
      version,
      depth: item.depth,
      optional: item.optional,
      path: item.path,
      scripts: detail.scripts,
      implicitGyp: detail.implicitGyp,
      hasInstallScript: true,
    })
  }
  if (item.depth < state.maxDepth) {
    enqueueDeps(verObj, item.path, item.depth + 1, item.optional, state)
  } else {
    collectDepthBoundaryEdges(verObj, item.path, state)
  }
}

function finalizeDepthTruncation(state) {
  if (state.truncated) return
  for (const edgeKey of state.depthBoundaryEdges) {
    if (!state.seenEdges.has(edgeKey)) {
      state.truncated = true
      return
    }
  }
}

function seedRootDeps(pkg, rootName, maxDepth, state) {
  if (maxDepth >= 1) enqueueDeps(pkg, [rootName], 1, false, state)
  else collectDepthBoundaryEdges(pkg, [rootName], state)
}

async function runBfsLevel(frontier, ctx, state, workerCount) {
  let cursor = 0
  const worker = async () => {
    while (cursor < frontier.length) {
      if (state.visited.size >= state.maxPackages) {
        state.truncated = true
        return
      }
      const item = frontier[cursor]
      cursor += 1
      await processQueueItem(item, ctx, state)
    }
  }
  const n = Math.min(workerCount, frontier.length)
  await Promise.all(Array.from({ length: n }, () => worker()))
}

/**
 * 纯静态 HTTP GET 递归扫描传递依赖树，识别任意层级声明安装钩子的包（零安装、零代码执行）。
 */
export async function inspectTransitiveInstallScripts(
  pkg,
  {
    registryUrl = DEFAULT_NPM_REGISTRY,
    maxDepth = 4,
    maxPackages = 60,
    concurrency = 6,
    timeoutMs = 10000,
    fetchImpl = globalThis.fetch,
  } = {},
) {
  const rootName = pkg?.name || '(root)'
  const state = {
    nextQueue: [],
    visited: new Set(),
    seenEdges: new Set(),
    depthBoundaryEdges: new Set(),
    packumentCache: new Map(),
    hits: [],
    errors: [],
    maxDepth,
    maxPackages,
    maxDepthReached: 0,
    truncated: false,
  }
  seedRootDeps(pkg, rootName, maxDepth, state)

  const ctx = { baseUrl: String(registryUrl).replace(/\/$/, ''), timeoutMs, fetchImpl }
  const workerCount = Math.max(1, Math.min(concurrency, 16))

  // 按层并发 BFS：确保每层全部展开后再进入下一层，避免快深分支抢先占坑导致浅层共享节点漏扫子依赖。
  while (state.nextQueue.length > 0) {
    if (state.visited.size >= state.maxPackages) {
      state.truncated = true
      break
    }
    const frontier = state.nextQueue
    state.nextQueue = []
    await runBfsLevel(frontier, ctx, state, workerCount)
  }

  finalizeDepthTruncation(state)
  state.hits.sort((a, b) => a.depth - b.depth || a.name.localeCompare(b.name))
  return {
    root: pkg?.name || null,
    scannedCount: state.visited.size,
    maxDepth,
    maxPackages,
    maxDepthReached: state.maxDepthReached,
    truncated: state.truncated,
    hits: state.hits,
    errors: state.errors,
  }
}

function resolveExtractedPkgDir(extractDir) {
  const standard = join(extractDir, 'package')
  if (existsSync(join(standard, 'package.json'))) return standard
  for (const e of readdirSync(extractDir, { withFileTypes: true })) {
    if (e.isDirectory() && existsSync(join(extractDir, e.name, 'package.json'))) {
      return join(extractDir, e.name)
    }
  }
  return extractDir
}

/** 本地路径守卫：仅允许删除系统临时目录下由本模块创建的 dsh-audit-tarball-* 目录。 */
function removeAuditTempDir(dir) {
  const abs = resolve(dir)
  if (resolve(dirname(abs)) !== resolve(tmpdir()) || !basename(abs).startsWith(AUDIT_TMP_PREFIX)) {
    throw new Error(`拒绝删除非审计临时目录: ${abs}`)
  }
  rmSync(abs, { recursive: true, force: true })
}

async function fetchTarballArtifact(spec, baseUrl, timeoutMs, fetchImpl) {
  const { name, range } = parseNpmSpec(spec)
  const doc = await fetchJsonWithTimeout(
    fetchImpl,
    `${baseUrl}/${encodePkgName(name)}`,
    'application/vnd.npm.install-v1+json',
    timeoutMs,
  )
  const version = resolveVersionFromPackument(doc, range)
  const verMeta = version ? doc.versions?.[version] : null
  if (!verMeta) throw new Error(`找不到匹配版本: ${spec}`)
  const tarballUrl = verMeta.dist?.tarball
  if (!tarballUrl) throw new Error(`包 ${name}@${version} 缺少 dist.tarball`)
  const tgzRes = await fetchImpl(tarballUrl, { signal: AbortSignal.timeout(timeoutMs) })
  if (!tgzRes.ok) throw new Error(`下载 tarball 失败 (HTTP ${tgzRes.status}): ${tarballUrl}`)
  return { name, version, verMeta, tarballUrl, tgzBuf: Buffer.from(await tgzRes.arrayBuffer()) }
}

async function scanOptionalDepsTree(pkgDir, baseUrl, timeoutMs, fetchImpl) {
  let pkgJson = null
  try {
    pkgJson = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'))
  } catch {}
  if (!pkgJson) return null
  return inspectTransitiveInstallScripts(pkgJson, { registryUrl: baseUrl, timeoutMs, fetchImpl })
}

/**
 * 无安装离线验货：拉取 npm packument 与 .tgz，纯 Node 安全解包到临时目录后执行
 * checkPublish + inspectPackageSecurity + 可选传递依赖扫描，并在 finally 彻底清理临时目录。
 */
export async function auditNpmPackage(
  spec,
  {
    registryUrl = DEFAULT_NPM_REGISTRY,
    checkDepsTree = false,
    timeoutMs = 15000,
    fetchImpl = globalThis.fetch,
  } = {},
) {
  const baseUrl = String(registryUrl).replace(/\/$/, '')
  const { name, version, verMeta, tarballUrl, tgzBuf } = await fetchTarballArtifact(
    spec,
    baseUrl,
    timeoutMs,
    fetchImpl,
  )
  const tmpDir = mkdtempSync(join(tmpdir(), AUDIT_TMP_PREFIX))
  try {
    const extracted = extractTarballSafe(tgzBuf, tmpDir)
    const pkgDir = resolveExtractedPkgDir(tmpDir)
    const { checkPublish } = await import('./index.mjs')
    const publish = checkPublish(pkgDir, { pack: false, security: true, isExtractedTarball: true })
    const transitiveInstallScripts = checkDepsTree
      ? await scanOptionalDepsTree(pkgDir, baseUrl, timeoutMs, fetchImpl)
      : null
    return {
      spec,
      name,
      version,
      tarballUrl,
      tarballBytes: tgzBuf.length,
      registryUnpackedSize: verMeta.dist?.unpackedSize ?? null,
      integrity: verMeta.dist?.integrity ?? null,
      publish,
      security: publish.security,
      transitiveInstallScripts,
      skippedSymlinks: extracted.skippedSymlinks,
    }
  } finally {
    removeAuditTempDir(tmpDir)
  }
}
