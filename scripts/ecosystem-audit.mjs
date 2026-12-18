#!/usr/bin/env node
/**
 * DSH 热门插件静态打包体检与隔离运行时延迟实测脚本。
 *
 * 隔离红线：
 * - 绝不触碰用户真实 DSH_HOME / APPDATA，也不启动 Electron 桌面窗口；
 * - 全部临时目录通过 dsh-isolated-env 的 createTempHome / safeRemoveHome 建删；
 * - 所有运行时子进程显式注入 ELECTRON_RUN_AS_NODE=1 与独立 DSH_HOME / PNPM_HOME。
 *
 * 用法：
 *   node scripts/ecosystem-audit.mjs [options]
 *   --catalog <url|path>      插件目录 JSON（默认 https://awesome-dsh-plugin.com/plugins.json）
 *   --top <n>                 社区按 30 天下载量选取的前 N 个 npm 包（默认 30）
 *   --bench-limit <n>         阶段 B 最多实测的社区插件数（默认 17，另加作者对照包）
 *   --baseline-runs <n>       空载基线重复次数（默认 3）
 *   --turn-runs <n>           每个隔离实例执行的 Mock-LLM 对话轮次（默认 3）
 *   --install-timeout <ms>    单包安装超时毫秒（默认 60000）
 *   --boot-timeout <ms>       单包冷启动超时毫秒（默认 30000）
 *   --turn-timeout <ms>       单轮对话超时毫秒（默认 25000）
 *   --dsh-cli <path>          指定 dsh CLI 路径（默认 DSH_CLI 或 dsh.cmd/dsh）
 *   --out <path>              输出 JSON 路径（默认 docs/report/data.json）
 *   --static-only             仅执行阶段 A（静态体检）
 *   --no-author               不附加作者对照包
 */

import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import os from 'node:os'
import { dirname, extname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import {
  DEFAULT_DSH_CLI,
  acquireSlot,
  createTempHome,
  freePort,
  killChild,
  mockPatch,
  safeRemoveHome,
  seedWorkspace,
} from 'dsh-isolated-env'
import { startMockServer } from 'dsh-llm-mock'
import { clientEntryPath, compatCheck, extractWarnings, runFileChecks } from 'dsh-plugin-compat'
import { checkPublish } from 'dsh-plugin-publish-check'

const DEFAULT_CATALOG_URL = 'https://awesome-dsh-plugin.com/plugins.json'
const NPM_REGISTRY = 'https://registry.npmjs.org'
const NPM_DOWNLOADS_API = 'https://api.npmjs.org/downloads/point/last-month'

const AUTHOR_CONTROL_PACKAGES = [
  {
    npm: '@metal-huang/dsh-workspace-split',
    repoUrl:
      'https://github.com/metal-huang/dsh-workspace-split/tree/main/packages/dsh-workspace-split',
    category: 'ui',
  },
  {
    npm: 'dsh-prompt-wit',
    repoUrl: 'https://github.com/metal-huang/dsh-prompt-wit/tree/main/packages/dsh-prompt-wit',
    category: 'ui',
  },
  {
    npm: 'dsh-session-recap',
    repoUrl:
      'https://github.com/metal-huang/dsh-session-recap/tree/main/packages/dsh-session-recap',
    category: 'session',
  },
]

const HIGH_RISK_NATIVE_DEPS = new Set([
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

const MEDIUM_RISK_BUILD_DEPS = [
  'esbuild',
  '@swc/',
  '@node-rs/',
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
]

const BINARY_EXTS = new Set(['.node', '.dll', '.exe', '.so', '.dylib'])
const INSTALL_SCRIPT_KEYS = ['preinstall', 'install', 'postinstall']

function parseArgs(argv) {
  const opts = {
    catalog: DEFAULT_CATALOG_URL,
    top: 30,
    benchLimit: 18,
    baselineRuns: 3,
    turnRuns: 3,
    installTimeoutMs: 60000,
    bootTimeoutMs: 30000,
    turnTimeoutMs: 25000,
    dshCli: DEFAULT_DSH_CLI,
    out: resolve('docs/report/data.json'),
    staticOnly: false,
    includeAuthor: true,
  }
  const numKeys = {
    '--top': 'top',
    '--bench-limit': 'benchLimit',
    '--baseline-runs': 'baselineRuns',
    '--turn-runs': 'turnRuns',
    '--install-timeout': 'installTimeoutMs',
    '--boot-timeout': 'bootTimeoutMs',
    '--turn-timeout': 'turnTimeoutMs',
  }
  const strKeys = {
    '--catalog': 'catalog',
    '--dsh-cli': 'dshCli',
    '--out': 'out',
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--static-only') opts.staticOnly = true
    else if (arg === '--no-author') opts.includeAuthor = false
    else if (numKeys[arg]) opts[numKeys[arg]] = Number(argv[++i])
    else if (strKeys[arg]) opts[strKeys[arg]] = argv[++i]
  }
  opts.out = resolve(opts.out)
  return opts
}

function median(values) {
  const nums = values
    .filter((v) => typeof v === 'number' && Number.isFinite(v))
    .sort((a, b) => a - b)
  if (!nums.length) return null
  const mid = Math.floor(nums.length / 2)
  const val = nums.length % 2 === 1 ? nums[mid] : (nums[mid - 1] + nums[mid]) / 2
  return Number(val.toFixed(1))
}

function maxVal(values) {
  const nums = values.filter((v) => typeof v === 'number' && Number.isFinite(v))
  return nums.length ? Number(Math.max(...nums).toFixed(1)) : null
}

function round1(value) {
  return typeof value === 'number' && Number.isFinite(value) ? Number(value.toFixed(1)) : null
}

function slugify(pkgName) {
  return String(pkgName).replace(/[^a-zA-Z0-9._-]+/g, '__')
}

async function fetchJson(url, timeoutMs = 30000) {
  const res = await fetch(url, {
    headers: { accept: 'application/json', 'user-agent': 'dsh-plugin-toolchain-ecosystem-audit' },
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status} for ${url}`)
    err.status = res.status
    throw err
  }
  return res.json()
}

async function loadCatalog(source) {
  if (/^https?:\/\//i.test(source)) {
    return fetchJson(source, 90000)
  }
  const raw = await readFile(resolve(source), 'utf8')
  return JSON.parse(raw)
}

function buildNpmMeta(doc, latest) {
  const ver = doc.versions[latest]
  const dist = ver.dist || {}
  return {
    version: latest,
    publishedAt: (doc.time && doc.time[latest]) || null,
    tarballUrl: dist.tarball || null,
    registryUnpackedSize: dist.unpackedSize ?? null,
    registryBin: ver.bin || null,
    npmVersion: ver._npmVersion || null,
    integrity: dist.integrity || null,
    license: ver.license || doc.license || null,
    description: ver.description || doc.description || '',
  }
}

async function fetchNpmMeta(pkgName) {
  const url = `${NPM_REGISTRY}/${encodeURIComponent(pkgName)}`
  const doc = await fetchJson(url, 25000)
  const latest = doc['dist-tags'] && doc['dist-tags'].latest
  if (!latest || !doc.versions || !doc.versions[latest]) {
    throw new Error(`No latest version metadata for ${pkgName}`)
  }
  return buildNpmMeta(doc, latest)
}

async function fetchLiveMonthlyDownloads(pkgName) {
  try {
    const data = await fetchJson(`${NPM_DOWNLOADS_API}/${encodeURIComponent(pkgName)}`, 15000)
    return typeof data.downloads === 'number' ? data.downloads : null
  } catch {
    return null
  }
}

function rankUniqueNpmEntries(plugins) {
  const published = plugins.filter((p) => typeof p.npm === 'string' && p.npm.trim().length > 0)
  published.sort(
    (a, b) => (b.downloads || 0) - (a.downloads || 0) || (b.stars || 0) - (a.stars || 0),
  )
  const seen = new Set()
  const unique = []
  for (const item of published) {
    const name = item.npm.trim()
    if (seen.has(name)) continue
    seen.add(name)
    unique.push(item)
  }
  return unique
}

function buildSampleItem(fields) {
  const desc = fields.entry?.description || {}
  return {
    rank: fields.rank,
    npm: fields.npm,
    authorRepo: fields.authorRepo,
    catalogName: fields.entry?.name || fields.npm,
    owner: fields.owner,
    repoUrl: fields.repoUrl,
    category: fields.category,
    downloads30d: fields.downloads30d,
    downloadsSource: fields.downloadsSource,
    stars: fields.stars,
    descriptionZh: desc.zh || '',
    descriptionEn: desc.en || fields.meta.description || '',
    meta: fields.meta,
  }
}

async function selectSample(catalog, opts) {
  const ranked = rankUniqueNpmEntries(catalog.plugins || [])
  const selected = []
  const skipped = []
  const byName = new Map(ranked.map((p) => [p.npm.trim(), p]))
  const dlSource = `awesome-dsh-plugin (${catalog.updated || 'unknown'})`

  for (const entry of ranked) {
    if (selected.length >= opts.top) break
    const npmName = entry.npm.trim()
    try {
      const meta = await fetchNpmMeta(npmName)
      if (!meta.tarballUrl) throw new Error('Missing dist.tarball')
      selected.push(
        buildSampleItem({
          rank: selected.length + 1,
          npm: npmName,
          authorRepo: false,
          entry,
          owner: entry.owner || '',
          repoUrl: entry.url || '',
          category: entry.category || 'other',
          downloads30d: entry.downloads ?? null,
          downloadsSource: dlSource,
          stars: entry.stars ?? null,
          meta,
        }),
      )
    } catch (err) {
      skipped.push({
        npm: npmName,
        downloads30d: entry.downloads ?? null,
        reason: String(err.message || err),
      })
    }
  }

  if (opts.includeAuthor) {
    await appendAuthorControls(selected, byName, catalog.updated)
  }
  return { selected, skipped, totalNpmInCatalog: ranked.length }
}

async function appendAuthorControls(selected, byName, catalogUpdated) {
  const existing = new Set(selected.map((s) => s.npm))
  const today = new Date().toISOString().slice(0, 10)
  for (const ctrl of AUTHOR_CONTROL_PACKAGES) {
    if (existing.has(ctrl.npm)) {
      const hit = selected.find((s) => s.npm === ctrl.npm)
      if (hit) hit.authorRepo = true
      continue
    }
    const cat = byName.get(ctrl.npm) || null
    const meta = await fetchNpmMeta(ctrl.npm)
    const downloads30d = cat ? (cat.downloads ?? null) : await fetchLiveMonthlyDownloads(ctrl.npm)
    const downloadsSource = cat
      ? `awesome-dsh-plugin (${catalogUpdated || 'unknown'})`
      : `api.npmjs.org last-month (${today})`
    selected.push(
      buildSampleItem({
        rank: null,
        npm: ctrl.npm,
        authorRepo: true,
        entry: cat,
        owner: 'metal-huang',
        repoUrl: (cat && cat.url) || ctrl.repoUrl,
        category: (cat && cat.category) || ctrl.category,
        downloads30d,
        downloadsSource,
        stars: (cat && cat.stars) || 0,
        meta,
      }),
    )
  }
}

function walkFiles(dir, prefix = '') {
  const files = []
  let entries = []
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return files
  }
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name
    const abs = join(dir, entry.name)
    if (entry.isDirectory()) {
      files.push(...walkFiles(abs, rel))
    } else if (entry.isFile()) {
      try {
        files.push({ rel, size: statSync(abs).size })
      } catch {}
    }
  }
  return files
}

function inspectPackageFiles(pkgDir) {
  const files = walkFiles(pkgDir)
  let unpackedBytes = 0
  let hasSourceMap = false
  let hasNodeModulesInTarball = false
  const nativeBinaries = []
  for (const f of files) {
    unpackedBytes += f.size
    if (f.rel.endsWith('.map')) hasSourceMap = true
    if (f.rel === 'node_modules' || f.rel.startsWith('node_modules/'))
      hasNodeModulesInTarball = true
    if (BINARY_EXTS.has(extname(f.rel).toLowerCase())) nativeBinaries.push(f.rel)
  }
  const largestFiles = [...files]
    .sort((a, b) => b.size - a.size)
    .slice(0, 3)
    .map((f) => ({ path: f.rel, bytes: f.size }))
  return {
    fileCount: files.length,
    unpackedBytes,
    hasSourceMap,
    hasNodeModulesInTarball,
    nativeBinaries,
    largestFiles,
  }
}

function analyzeNativeBuildRisk(pkg, nativeBinaries) {
  const scripts = pkg.scripts || {}
  const lifecycleScripts = {}
  for (const key of [...INSTALL_SCRIPT_KEYS, 'prepare']) {
    if (typeof scripts[key] === 'string' && scripts[key].trim()) {
      lifecycleScripts[key] = scripts[key].trim()
    }
  }
  const hasInstallScript = INSTALL_SCRIPT_KEYS.some((k) => Boolean(lifecycleScripts[k]))
  const allDeps = [
    ...Object.keys(pkg.dependencies || {}),
    ...Object.keys(pkg.optionalDependencies || {}),
  ]
  const highDeps = allDeps.filter((d) => HIGH_RISK_NATIVE_DEPS.has(d))
  const mediumDeps = allDeps.filter((d) =>
    MEDIUM_RISK_BUILD_DEPS.some((p) => d === p || d.startsWith(p)),
  )
  const scriptText = Object.values(lifecycleScripts).join(' ')
  const nativeScriptPattern = /\b(node-gyp|node-pty|prebuild-install|cmake-js|gyp)\b/i
  const hasNativeScriptRef = nativeScriptPattern.test(scriptText)

  let risk = 'none'
  if (hasInstallScript || highDeps.length > 0 || nativeBinaries.length > 0 || hasNativeScriptRef) {
    risk = 'high'
  } else if (mediumDeps.length > 0) {
    risk = 'medium'
  }
  return {
    risk,
    hasInstallScript,
    lifecycleScripts,
    nativeDeps: [...new Set([...highDeps, ...mediumDeps])],
    hasNativeScriptRef,
  }
}

function inspectPatchFile(pkgDir, patchRel) {
  if (!patchRel)
    return { patchPath: null, hasPatchFile: false, patchEntryCount: 0, patchTargets: [] }
  const full = join(pkgDir, patchRel)
  if (!existsSync(full)) {
    return { patchPath: patchRel, hasPatchFile: false, patchEntryCount: 0, patchTargets: [] }
  }
  const raw = readFileSync(full, 'utf8')
  const targets = []
  for (const line of raw.split(/\r?\n/)) {
    const m = /^\s*-\s*id:\s*['"]?([A-Za-z0-9._:/-]+)['"]?/.exec(line)
    if (m) targets.push(m[1])
  }
  return {
    patchPath: patchRel,
    hasPatchFile: true,
    patchEntryCount: targets.length,
    patchTargets: [...new Set(targets)].slice(0, 12),
  }
}

function resolveExtractedPkgDir(extractDir) {
  const standard = join(extractDir, 'package')
  if (existsSync(join(standard, 'package.json'))) return standard
  const entries = readdirSync(extractDir, { withFileTypes: true }).filter((e) => e.isDirectory())
  for (const e of entries) {
    const candidate = join(extractDir, e.name)
    if (existsSync(join(candidate, 'package.json'))) return candidate
  }
  return extractDir
}

function detectToolchainCaveats(publish, registryBin) {
  const caveats = []
  const negatedFiles = publish.checks.filter(
    (c) => c.status === 'warn' && c.name.startsWith('files 项不存在: !'),
  )
  if (negatedFiles.length > 0) {
    caveats.push({
      code: 'files-negation-false-positive',
      count: negatedFiles.length,
      note: 'dsh-plugin-publish-check 将 package.json#files 中的 ! 排除模式误判为文件不存在',
    })
  }
  const dotSlashBins = publish.checks.filter(
    (c) => c.status === 'error' && c.name.includes('路径不应以 ./ 开头'),
  )
  if (dotSlashBins.length > 0 && registryBin && Object.keys(registryBin).length > 0) {
    caveats.push({
      code: 'bin-dotslash-normalized-by-npm',
      count: dotSlashBins.length,
      note: 'tarball 内 package.json 含 ./ 前缀，但 npm registry packument 已自动规范化保留该 bin',
    })
  }
  return caveats
}

function computeStaticStatus(publishResult, hasDshBundle, nativeInfo) {
  if (publishResult.errors.length > 0) return 'fail'
  if (publishResult.warnings.length > 0 || !hasDshBundle || nativeInfo.hasInstallScript) {
    return 'warn'
  }
  return 'pass'
}

async function auditTarballStatic(item, scratchHome) {
  const slug = slugify(item.npm)
  const tgzPath = join(scratchHome, `${slug}.tgz`)
  const extractDir = join(scratchHome, slug)
  await mkdir(extractDir, { recursive: true })

  const res = await fetch(item.meta.tarballUrl, { signal: AbortSignal.timeout(60000) })
  if (!res.ok) throw new Error(`Tarball HTTP ${res.status}`)
  const buf = Buffer.from(await res.arrayBuffer())
  await writeFile(tgzPath, buf)

  const tarRes = spawnSync('tar', ['-xzf', tgzPath, '-C', extractDir], {
    encoding: 'utf8',
    timeout: 30000,
  })
  if (tarRes.status !== 0) {
    throw new Error(`tar extract failed (${tarRes.status}): ${(tarRes.stderr || '').slice(0, 300)}`)
  }

  const pkgDir = resolveExtractedPkgDir(extractDir)
  const pkg = JSON.parse(await readFile(join(pkgDir, 'package.json'), 'utf8'))
  const fileStats = inspectPackageFiles(pkgDir)
  const publish = checkPublish(pkgDir, { pack: false })
  const dsh = pkg.dsh || {}
  const hasDshBundle = Boolean(dsh.bundle)
  const patchInfo = inspectPatchFile(
    pkgDir,
    typeof dsh.bundle?.patch === 'string' ? dsh.bundle.patch : null,
  )
  const hasClientDeclared = Boolean(dsh.client || pkg.exports?.['./client'])
  const clientEntry = clientEntryPath(pkg)
  const hasClientFile = Boolean(
    (clientEntry && existsSync(join(pkgDir, clientEntry))) || existsSync(join(pkgDir, 'client.js')),
  )
  const deps = Object.keys(pkg.dependencies || {})
  const nativeInfo = analyzeNativeBuildRisk(pkg, fileStats.nativeBinaries)

  return {
    version: item.meta.version,
    publishedAt: item.meta.publishedAt,
    tarballBytes: buf.length,
    unpackedBytes: fileStats.unpackedBytes,
    registryUnpackedSize: item.meta.registryUnpackedSize,
    fileCount: fileStats.fileCount,
    largestFiles: fileStats.largestFiles,
    hasSourceMap: fileStats.hasSourceMap,
    hasNodeModulesInTarball: fileStats.hasNodeModulesInTarball,
    nativeBinaries: fileStats.nativeBinaries,
    depCount: deps.length,
    deps,
    peerDepCount: Object.keys(pkg.peerDependencies || {}).length,
    optionalDepCount: Object.keys(pkg.optionalDependencies || {}).length,
    hasDshBundle,
    ...patchInfo,
    hasClientDeclared,
    clientEntry,
    hasClientFile,
    nativeBuild: nativeInfo,
    publishCheck: {
      errorCount: publish.errors.length,
      warningCount: publish.warnings.length,
      errors: publish.errors,
      warnings: publish.warnings,
      issues: publish.checks
        .filter((c) => c.status !== 'ok')
        .map((c) => ({ status: c.status, name: c.name, detail: c.detail, fix: c.fix })),
      toolchainCaveats: detectToolchainCaveats(publish, item.meta.registryBin),
    },
    staticStatus: computeStaticStatus(publish, hasDshBundle, nativeInfo),
  }
}

function buildIsolatedEnv(home, storeHome, mockUrl) {
  return {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
    DSH_HOME: home,
    DSH_AGENTS_HOME: join(home, '.agents'),
    DSH_TELEMETRY_DISABLED: '1',
    MOCK_KEY: 'dummy',
    DEEPSEEK_API_KEY: 'mock-key',
    DEEPSEEK_BASE_URL: mockUrl,
    PNPM_HOME: join(storeHome, 'pnpm-home'),
    XDG_CACHE_HOME: join(home, '.cache'),
    XDG_CONFIG_HOME: join(home, '.config'),
    XDG_DATA_HOME: join(home, '.data'),
    XDG_STATE_HOME: join(home, '.state'),
  }
}

function quoteCmd(cmd, args) {
  const q = (s) => '"' + String(s).replace(/"/g, '\\"') + '"'
  return [q(cmd), ...args.map(q)].join(' ')
}

function runDshAsync(dshCli, args, { env, cwd, timeoutMs = 60000 }) {
  return new Promise((resolveRun) => {
    const t0 = performance.now()
    const child =
      process.platform === 'win32'
        ? spawn(quoteCmd(dshCli, args), {
            shell: true,
            env,
            cwd,
            stdio: ['ignore', 'pipe', 'pipe'],
          })
        : spawn(dshCli, args, { env, cwd, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    let timedOut = false
    const timer = setTimeout(async () => {
      timedOut = true
      await killChild(child)
    }, timeoutMs)
    child.stdout?.on('data', (d) => (stdout += String(d)))
    child.stderr?.on('data', (d) => (stderr += String(d)))
    child.once('error', (err) => {
      clearTimeout(timer)
      resolveRun({
        code: -1,
        stdout,
        stderr: stderr + String(err.message || err),
        ms: round1(performance.now() - t0),
        timedOut,
      })
    })
    child.once('exit', (code) => {
      clearTimeout(timer)
      resolveRun({
        code: timedOut ? -1 : code,
        stdout,
        stderr,
        ms: round1(performance.now() - t0),
        timedOut,
      })
    })
  })
}

async function measureWebBoot(dshCli, profileName, env, cwd, timeoutMs) {
  const port = await freePort()
  const args = ['--profile', profileName, '--no-open', '--port', String(port)]
  const t0 = performance.now()
  const child =
    process.platform === 'win32'
      ? spawn(quoteCmd(dshCli, args), { shell: true, env, cwd, stdio: ['ignore', 'pipe', 'pipe'] })
      : spawn(dshCli, args, { env, cwd, stdio: ['ignore', 'pipe', 'pipe'] })
  let log = ''
  try {
    const bootMs = await new Promise((resolveBoot, rejectBoot) => {
      let done = false
      const timer = setTimeout(() => {
        if (done) return
        done = true
        rejectBoot(new Error(`web boot timeout (${timeoutMs}ms)`))
      }, timeoutMs)
      const onData = (chunk) => {
        log += String(chunk)
        if (!done && /dsh web:\s*http:\/\/\S+/.test(log)) {
          done = true
          clearTimeout(timer)
          resolveBoot(round1(performance.now() - t0))
        }
      }
      child.stdout?.on('data', onData)
      child.stderr?.on('data', onData)
      child.once('error', (err) => {
        if (done) return
        done = true
        clearTimeout(timer)
        rejectBoot(err)
      })
      child.once('exit', (code) => {
        if (done) return
        done = true
        clearTimeout(timer)
        rejectBoot(new Error(`web exited early (${code})`))
      })
    })
    const errLines = log
      .split(/\r?\n/)
      .filter((l) => /\b(error|failed|exception)\b/i.test(l) && !/dsh web:/i.test(l))
      .slice(0, 6)
    return { ok: true, bootMs, error: null, runtimeErrors: errLines }
  } catch (err) {
    return {
      ok: false,
      bootMs: null,
      error: `${String(err.message || err)} | ${log.trim().slice(-400)}`,
      runtimeErrors: [],
    }
  } finally {
    await killChild(child)
  }
}

function extractTurnEvent(msg) {
  const params = msg.params || {}
  const event = params.event || msg.event || {}
  const session = params.session || {}
  return {
    type: msg.type || event.type || params.type || null,
    sid: params.sessionId || msg.sessionId || session.id || null,
  }
}

function handleSdkLine(line, pending, turnWaiters) {
  let msg
  try {
    msg = JSON.parse(line)
  } catch {
    return
  }
  if (msg.id !== undefined && msg.method === undefined) {
    const fn = pending.get(msg.id)
    if (fn) {
      pending.delete(msg.id)
      fn(msg)
    }
    return
  }
  const { type, sid } = extractTurnEvent(msg)
  if (type === 'turn/end' && sid && turnWaiters.has(sid)) {
    const fn = turnWaiters.get(sid)
    turnWaiters.delete(sid)
    fn({ ok: true })
  }
}

function createSdkClient(dshCli, profileName, env, cwd) {
  const args = ['--profile', profileName]
  const child =
    process.platform === 'win32'
      ? spawn(quoteCmd(dshCli, args), { shell: true, env, cwd, stdio: ['pipe', 'pipe', 'pipe'] })
      : spawn(dshCli, args, { env, cwd, stdio: ['pipe', 'pipe', 'pipe'] })
  const pending = new Map()
  const turnWaiters = new Map()
  let stderr = ''
  let nextId = 1

  child.stderr?.on('data', (d) => (stderr += String(d)))
  const failAll = (reason) => {
    for (const [id, fn] of pending) {
      pending.delete(id)
      fn({ error: { message: reason } })
    }
    for (const [sid, fn] of turnWaiters) {
      turnWaiters.delete(sid)
      fn({ error: reason })
    }
  }
  child.once('error', (err) => failAll(`spawn error: ${err.message}`))
  child.once('exit', (code) => failAll(`sdk exited (${code})`))

  const rl = createInterface({ input: child.stdout })
  rl.on('line', (line) => handleSdkLine(line, pending, turnWaiters))

  const request = (method, params, timeoutMs) =>
    new Promise((resolveReq) => {
      const id = nextId++
      const timer = setTimeout(() => {
        if (pending.delete(id)) resolveReq({ error: { message: `timeout ${method}` } })
      }, timeoutMs)
      pending.set(id, (resp) => {
        clearTimeout(timer)
        resolveReq(resp)
      })
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
    })

  const waitTurnEnd = (sid, timeoutMs) =>
    new Promise((resolveTurn) => {
      const timer = setTimeout(() => {
        if (turnWaiters.delete(sid)) resolveTurn({ error: `turn/end timeout (${timeoutMs}ms)` })
      }, timeoutMs)
      turnWaiters.set(sid, (ev) => {
        clearTimeout(timer)
        resolveTurn(ev)
      })
    })

  return {
    request,
    waitTurnEnd,
    stderr: () => stderr,
    close: async () => {
      rl.close()
      await killChild(child)
    },
  }
}

async function measureSdkAndTurns(dshCli, profileName, env, workDir, opts) {
  const t0 = performance.now()
  const sdk = createSdkClient(dshCli, profileName, env, workDir)
  try {
    const init = await sdk.request(
      'initialize',
      { provider: 'mock', model: 'mock/echo', cwd: workDir },
      opts.bootTimeoutMs,
    )
    if (init.error) {
      return {
        sdkBootOk: false,
        sdkBootMs: null,
        turnOk: false,
        turnsMs: [],
        turnP50Ms: null,
        turnMaxMs: null,
        error: `initialize: ${init.error.message} | ${sdk.stderr().trim().slice(-300)}`,
      }
    }
    const sdkBootMs = round1(performance.now() - t0)
    const turnsMs = []
    for (let i = 1; i <= opts.turnRuns; i += 1) {
      const sid = `bench-sess-${process.pid}-${i}`
      const donePromise = sdk.waitTurnEnd(sid, opts.turnTimeoutMs)
      const tp0 = performance.now()
      const pr = await sdk.request(
        'session/prompt',
        {
          sessionId: sid,
          cwd: workDir,
          contentBlocks: [{ type: 'text', text: `benchmark turn ${i}` }],
        },
        opts.turnTimeoutMs,
      )
      if (pr.error) {
        return {
          sdkBootOk: true,
          sdkBootMs,
          turnOk: false,
          turnsMs,
          turnP50Ms: median(turnsMs),
          turnMaxMs: maxVal(turnsMs),
          error: `prompt(${i}): ${pr.error.message}`,
        }
      }
      const end = await donePromise
      if (end.error) {
        return {
          sdkBootOk: true,
          sdkBootMs,
          turnOk: false,
          turnsMs,
          turnP50Ms: median(turnsMs),
          turnMaxMs: maxVal(turnsMs),
          error: `turn(${i}): ${end.error}`,
        }
      }
      turnsMs.push(round1(performance.now() - tp0))
    }
    return {
      sdkBootOk: true,
      sdkBootMs,
      turnOk: true,
      turnsMs,
      turnP50Ms: median(turnsMs),
      turnMaxMs: maxVal(turnsMs),
      error: null,
    }
  } finally {
    await sdk.close()
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function withProtectedHome(kind, reason, fn) {
  const home = await createTempHome(kind)
  const releaseSlot = await acquireSlot({ slots: 0, home })
  try {
    return await fn(home)
  } finally {
    if (process.platform === 'win32') await sleep(800)
    try {
      const first = await safeRemoveHome(home, { reason })
      if (!first.removed && !first.skipped && process.platform === 'win32') {
        await sleep(1500)
        await safeRemoveHome(home, { reason: `${reason}-retry`, allowLegacyUnowned: true }).catch(
          () => {},
        )
      }
    } catch (err) {
      console.error(`[audit][cleanup-warn] ${home}: ${String(err.message || err)}`)
    } finally {
      await releaseSlot().catch(() => {})
    }
  }
}

async function runSingleIsolatedBench({ spec, pluginName, storeHome, opts }) {
  return withProtectedHome('bench', `bench-${pluginName || 'baseline'}`, async (home) => {
    const seq = Array.from({ length: Math.max(10, opts.turnRuns * 4) }, () => 'success')
    const mock = await startMockServer({ port: 0, sequence: seq, successText: 'OK_BENCH' })
    const env = buildIsolatedEnv(home, storeHome, mock.url)

    try {
      await seedWorkspace(home)
      const workDir = join(home, 'work')
      await mkdir(workDir, { recursive: true })

      const webInit = await runDshAsync(
        opts.dshCli,
        ['--profile', 'bench-web', '--from-default-profile', 'web', '--dump-config'],
        { env, cwd: home, timeoutMs: opts.bootTimeoutMs },
      )
      if (webInit.code !== 0) {
        return {
          installOk: false,
          installError: `web profile init failed: ${webInit.stderr.slice(-300)}`,
        }
      }

      let installMs = null
      let pnpmIgnoredBuilds = false
      let fileChecks = null
      if (spec) {
        const addRes = await runDshAsync(
          opts.dshCli,
          ['plugin', '--profile', 'bench-web', 'add', spec],
          { env, cwd: home, timeoutMs: opts.installTimeoutMs },
        )
        installMs = addRes.ms
        const combined = `${addRes.stdout}\n${addRes.stderr}`
        pnpmIgnoredBuilds = /ERR_PNPM_IGNORED_BUILDS|Ignored build scripts/i.test(combined)
        if (addRes.code !== 0) {
          return {
            installOk: false,
            installMs,
            pnpmIgnoredBuilds,
            installError: compactError(addRes, combined),
          }
        }
        fileChecks = runFileChecks(join(home, 'profiles', 'bench-web'), { plugin: pluginName })
      }

      const webDump = await runDshAsync(opts.dshCli, ['--profile', 'bench-web', '--dump-config'], {
        env,
        cwd: home,
        timeoutMs: opts.bootTimeoutMs,
      })
      const webDiag = extractDumpDiagnostics(webDump)
      await writeFile(join(home, 'profiles', 'bench-web', 'cordis.patch.yml'), mockPatch(mock.url))
      const webBoot = await measureWebBoot(opts.dshCli, 'bench-web', env, home, opts.bootTimeoutMs)

      const sdkResult = await runSdkPhase({ spec, home, workDir, env, mock, opts })
      return {
        installOk: true,
        installMs,
        pnpmIgnoredBuilds,
        installError: null,
        fileCheckIssues: fileChecks ? fileChecks.issues : [],
        fileCheckNotes: fileChecks ? fileChecks.notes : [],
        webDumpOk: webDump.code === 0,
        webDumpLines: webDump.stdout.split('\n').length,
        webDumpWarnings: webDiag.warnings,
        webDumpCompatFalsePositives: webDiag.compatFalsePositives,
        webBootOk: webBoot.ok,
        webBootMs: webBoot.bootMs,
        webBootError: webBoot.error,
        webRuntimeErrors: webBoot.runtimeErrors,
        ...sdkResult,
      }
    } finally {
      await mock.close()
    }
  })
}

async function runSdkPhase({ spec, home, workDir, env, mock, opts }) {
  const sdkInit = await runDshAsync(
    opts.dshCli,
    ['--profile', 'bench-sdk', '--from-default-profile', 'sdk', '--dump-config'],
    { env, cwd: home, timeoutMs: opts.bootTimeoutMs },
  )
  if (sdkInit.code !== 0) {
    return {
      sdkInstallOk: false,
      sdkDumpOk: false,
      sdkDumpWarnings: [],
      sdkBootOk: false,
      sdkBootMs: null,
      turnOk: false,
      turnsMs: [],
      turnP50Ms: null,
      turnMaxMs: null,
      mockRequests: 0,
      sdkError: `sdk profile init failed: ${sdkInit.stderr.slice(-200)}`,
    }
  }
  if (spec) {
    const addSdk = await runDshAsync(
      opts.dshCli,
      ['plugin', '--profile', 'bench-sdk', 'add', spec],
      {
        env,
        cwd: home,
        timeoutMs: opts.installTimeoutMs,
      },
    )
    if (addSdk.code !== 0) {
      return {
        sdkInstallOk: false,
        sdkDumpOk: false,
        sdkDumpWarnings: [],
        sdkBootOk: false,
        sdkBootMs: null,
        turnOk: false,
        turnsMs: [],
        turnP50Ms: null,
        turnMaxMs: null,
        mockRequests: 0,
        sdkError: compactError(addSdk, `${addSdk.stdout}\n${addSdk.stderr}`),
      }
    }
  }
  const sdkDump = await runDshAsync(opts.dshCli, ['--profile', 'bench-sdk', '--dump-config'], {
    env,
    cwd: home,
    timeoutMs: opts.bootTimeoutMs,
  })
  const sdkDiag = extractDumpDiagnostics(sdkDump)
  await writeFile(join(home, 'profiles', 'bench-sdk', 'cordis.patch.yml'), mockPatch(mock.url))
  const beforeReqs = mock.requests.length
  const sdkBench = await measureSdkAndTurns(opts.dshCli, 'bench-sdk', env, workDir, opts)
  return {
    sdkInstallOk: true,
    sdkDumpOk: sdkDump.code === 0,
    sdkDumpWarnings: sdkDiag.warnings,
    sdkDumpCompatFalsePositives: sdkDiag.compatFalsePositives,
    sdkBootOk: sdkBench.sdkBootOk,
    sdkBootMs: sdkBench.sdkBootMs,
    turnOk: sdkBench.turnOk,
    turnsMs: sdkBench.turnsMs,
    turnP50Ms: sdkBench.turnP50Ms,
    turnMaxMs: sdkBench.turnMaxMs,
    mockRequests: mock.requests.length - beforeReqs,
    sdkError: sdkBench.error,
  }
}

function extractDumpDiagnostics(dumpRes) {
  const stderrWarnings = extractWarnings({ stdout: '', stderr: dumpRes.stderr })
  const rawAll = extractWarnings(dumpRes)
  const stderrSet = new Set(stderrWarnings)
  const compatFalsePositives = rawAll.filter((line) => !stderrSet.has(line))
  return { warnings: stderrWarnings, compatFalsePositives }
}

function compactError(res, combined) {
  if (res.timedOut) return `timeout after ${res.ms}ms`
  const lines = combined
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('Progress:'))
  const primary = lines.filter((l) =>
    /installation rejected|incompatible|ERR_PNPM|ERR_|error|failed/i.test(l),
  )
  const picked = (primary.length ? primary : lines).slice(0, 4)
  return picked.join(' | ').slice(0, 520)
}

async function measureBaseline(storeHome, opts) {
  const runs = []
  for (let i = 1; i <= opts.baselineRuns; i += 1) {
    console.log(`[baseline] run ${i}/${opts.baselineRuns}...`)
    const res = await runSingleIsolatedBench({ spec: null, pluginName: null, storeHome, opts })
    runs.push(res)
  }
  const allTurns = runs.flatMap((r) => r.turnsMs || [])
  const warmTurns = runs.flatMap((r) => (r.turnsMs || []).slice(1))
  return {
    runsCount: opts.baselineRuns,
    turnsPerRun: opts.turnRuns,
    webBootMs: median(runs.map((r) => r.webBootMs)),
    sdkBootMs: median(runs.map((r) => r.sdkBootMs)),
    turnP50Ms: median(allTurns),
    turnMaxMs: maxVal(allTurns),
    warmTurnP50Ms: median(warmTurns),
    webDumpWarnings: Math.max(0, ...runs.map((r) => (r.webDumpWarnings || []).length)),
    sdkDumpWarnings: Math.max(0, ...runs.map((r) => (r.sdkDumpWarnings || []).length)),
    rawRuns: runs.map((r) => ({
      webBootMs: r.webBootMs,
      sdkBootMs: r.sdkBootMs,
      turnsMs: r.turnsMs,
      webDumpWarnings: r.webDumpWarnings?.length ?? 0,
      sdkDumpWarnings: r.sdkDumpWarnings?.length ?? 0,
    })),
  }
}

function selectRuntimeCandidates(results, benchLimit) {
  const candidates = []
  const excluded = []
  for (const r of results) {
    if (r.authorRepo) {
      candidates.push(r)
      continue
    }
    if (!r.static?.hasDshBundle) {
      excluded.push({ npm: r.npm, rank: r.rank, reason: 'no dsh.bundle manifest' })
      continue
    }
    if (r.static?.nativeBuild?.risk === 'high') {
      excluded.push({
        npm: r.npm,
        rank: r.rank,
        reason: 'high native-build / install-script risk (excluded from auto install)',
      })
      continue
    }
    const communityPicked = candidates.filter((c) => !c.authorRepo).length
    if (communityPicked < benchLimit) {
      candidates.push(r)
    }
  }
  return { candidates, excluded }
}

function summarizeReport(records, baseline) {
  const community = records.filter((r) => !r.authorRepo)
  const author = records.filter((r) => r.authorRepo)
  const benchCommunity = community.filter((r) => r.runtime?.tested)
  const benchAll = records.filter((r) => r.runtime?.tested)
  return {
    communityCount: community.length,
    authorControlCount: author.length,
    staticPassCommunity: community.filter((r) => r.static?.staticStatus === 'pass').length,
    staticWarnCommunity: community.filter((r) => r.static?.staticStatus === 'warn').length,
    staticFailCommunity: community.filter((r) => r.static?.staticStatus === 'fail').length,
    withBundleCommunity: community.filter((r) => r.static?.hasDshBundle).length,
    withClientCommunity: community.filter((r) => r.static?.hasClientDeclared).length,
    withInstallScriptCommunity: community.filter((r) => r.static?.nativeBuild?.hasInstallScript)
      .length,
    highNativeRiskCommunity: community.filter((r) => r.static?.nativeBuild?.risk === 'high').length,
    zeroDepCommunity: community.filter((r) => r.static?.depCount === 0).length,
    medianUnpackedKBCommunity: round1(
      median(community.map((r) => (r.static?.unpackedBytes ?? 0) / 1024)),
    ),
    runtimeTestedTotal: benchAll.length,
    runtimeTestedCommunity: benchCommunity.length,
    runtimeInstallOkTotal: benchAll.filter((r) => r.runtime?.installOk).length,
    runtimeWebBootOkTotal: benchAll.filter((r) => r.runtime?.webBootOk).length,
    runtimeTurnOkTotal: benchAll.filter((r) => r.runtime?.turnOk).length,
    baselineWebBootMs: baseline?.webBootMs ?? null,
    baselineSdkBootMs: baseline?.sdkBootMs ?? null,
    baselineTurnP50Ms: baseline?.turnP50Ms ?? null,
  }
}

async function runStageA(selected) {
  return withProtectedHome('staticaudit', 'static-audit-complete', async (scratchHome) => {
    const records = []
    for (let i = 0; i < selected.length; i += 1) {
      const item = selected[i]
      const tag = item.authorRepo ? 'author' : `#${item.rank}`
      console.log(`[stage-A ${i + 1}/${selected.length}] ${tag} ${item.npm}@${item.meta.version}`)
      try {
        const staticAudit = await auditTarballStatic(item, scratchHome)
        records.push({
          rank: item.rank,
          npm: item.npm,
          authorRepo: item.authorRepo,
          catalogName: item.catalogName,
          owner: item.owner,
          repoUrl: item.repoUrl,
          category: item.category,
          downloads30d: item.downloads30d,
          downloadsSource: item.downloadsSource,
          stars: item.stars,
          descriptionZh: item.descriptionZh,
          descriptionEn: item.descriptionEn,
          static: staticAudit,
          runtime: { tested: false },
        })
      } catch (err) {
        records.push({
          rank: item.rank,
          npm: item.npm,
          authorRepo: item.authorRepo,
          catalogName: item.catalogName,
          owner: item.owner,
          repoUrl: item.repoUrl,
          category: item.category,
          downloads30d: item.downloads30d,
          downloadsSource: item.downloadsSource,
          stars: item.stars,
          descriptionZh: item.descriptionZh,
          descriptionEn: item.descriptionEn,
          static: { error: String(err.message || err), staticStatus: 'fail' },
          runtime: { tested: false },
        })
      }
    }
    return records
  })
}

function logBenchSummary(spec, runtime) {
  if (!runtime.installOk) {
    console.log(`  -> install=FAIL (${runtime.installMs}ms) ${runtime.installError}`)
    return
  }
  const wb = runtime.webBootOk ? `${runtime.webBootMs}ms(${runtime.webBootDeltaMs}ms)` : 'FAIL'
  const sb = runtime.sdkBootOk ? `${runtime.sdkBootMs}ms(${runtime.sdkBootDeltaMs}ms)` : 'FAIL'
  const tn = runtime.turnOk ? `${runtime.turnP50Ms}ms(${runtime.turnDeltaMs}ms)` : 'FAIL'
  const wWarn = (runtime.webDumpWarnings || []).length
  console.log(`  -> ${spec} | webBoot=${wb} sdkBoot=${sb} turnP50=${tn} webWarn=${wWarn}`)
}

async function runStageB(records, opts) {
  return withProtectedHome('pnpmstore', 'pnpm-store-cleanup', async (storeHome) => {
    const baseline = await measureBaseline(storeHome, opts)
    console.log(
      `[baseline] median webBoot=${baseline.webBootMs}ms sdkBoot=${baseline.sdkBootMs}ms turnP50=${baseline.turnP50Ms}ms turnMax=${baseline.turnMaxMs}ms`,
    )
    const { candidates, excluded } = selectRuntimeCandidates(records, opts.benchLimit)
    for (let i = 0; i < candidates.length; i += 1) {
      const rec = candidates[i]
      const spec = `${rec.npm}@${rec.static.version}`
      console.log(`[stage-B ${i + 1}/${candidates.length}] ${spec}`)
      const run = await runSingleIsolatedBench({ spec, pluginName: rec.npm, storeHome, opts })
      rec.runtime = {
        tested: true,
        ...run,
        webBootDeltaMs:
          run.webBootMs != null && baseline.webBootMs != null
            ? round1(run.webBootMs - baseline.webBootMs)
            : null,
        sdkBootDeltaMs:
          run.sdkBootMs != null && baseline.sdkBootMs != null
            ? round1(run.sdkBootMs - baseline.sdkBootMs)
            : null,
        turnDeltaMs:
          run.turnP50Ms != null && baseline.turnP50Ms != null
            ? round1(run.turnP50Ms - baseline.turnP50Ms)
            : null,
      }
      logBenchSummary(spec, rec.runtime)
    }
    return { baseline, excludedFromRuntime: excluded }
  })
}

async function main() {
  process.env.ELECTRON_RUN_AS_NODE = '1'
  const opts = parseArgs(process.argv.slice(2))
  console.log(`[audit] loading catalog from ${opts.catalog}`)
  const catalog = await loadCatalog(opts.catalog)
  const { selected, skipped, totalNpmInCatalog } = await selectSample(catalog, opts)
  console.log(
    `[audit] selected ${selected.length} packages (top=${opts.top}, skipped=${skipped.length})`,
  )

  const compat = compatCheck({ dshCli: opts.dshCli, profile: 'web' })
  console.log(`[audit] DSH version=${compat.version} compatVerdict=${compat.verdict}`)

  const records = await runStageA(selected)
  let baseline = null
  let excludedFromRuntime = []
  if (!opts.staticOnly) {
    const stageB = await runStageB(records, opts)
    baseline = stageB.baseline
    excludedFromRuntime = stageB.excludedFromRuntime
  }

  const report = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    environment: {
      os: `${os.platform()} ${os.release()} (${os.arch()})`,
      cpuModel: os.cpus()[0]?.model || 'unknown',
      cpuCores: os.cpus().length,
      nodeVersion: process.version,
      dshVersion: compat.version,
      dshCompatVerdict: compat.verdict,
      dshCompatEngines: compat.enginesRange,
      dshCompatTestedOn: compat.testedOn,
      catalogSource: opts.catalog.startsWith('http') ? opts.catalog : DEFAULT_CATALOG_URL,
      catalogUpdated: catalog.updated || null,
      catalogTotalEntries: catalog.count ?? (catalog.plugins || []).length,
      catalogNpmEntries: totalNpmInCatalog,
    },
    methodology: {
      topN: opts.top,
      benchLimitCommunity: opts.benchLimit,
      baselineRuns: opts.baselineRuns,
      turnRunsPerInstance: opts.turnRuns,
      installTimeoutMs: opts.installTimeoutMs,
      bootTimeoutMs: opts.bootTimeoutMs,
      turnTimeoutMs: opts.turnTimeoutMs,
      authorControlPackages: AUTHOR_CONTROL_PACKAGES.map((p) => p.npm),
      skippedFromRanking: skipped,
      excludedFromRuntime,
    },
    baseline,
    summary: summarizeReport(records, baseline),
    plugins: records,
  }

  await mkdir(dirname(opts.out), { recursive: true })
  await writeFile(opts.out, JSON.stringify(report, null, 2) + '\n', 'utf8')
  console.log(`[audit] wrote report to ${opts.out}`)
}

main().catch((err) => {
  console.error('[audit] fatal:', err)
  process.exit(1)
})
