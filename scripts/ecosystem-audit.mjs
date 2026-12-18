#!/usr/bin/env node
/**
 * DSH 热门插件离线安全体检与随机区组交替配对基准脚本（支持 Windows / Linux / Google Colab）。
 *
 * 隔离红线：
 * - 绝不触碰用户真实 DSH_HOME / APPDATA，也不启动 Electron 桌面窗口；
 * - 全部临时目录通过 dsh-isolated-env 的 createTempHome / safeRemoveHome 建删；
 * - 所有运行时子进程显式注入 ELECTRON_RUN_AS_NODE=1 与独立 DSH_HOME / PNPM_HOME；
 * - 阶段 A 纯 Node 安全解包 + 离线魔数/脚本/传递依赖静态扫描，零安装、零代码执行。
 */

import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import os from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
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
import {
  checkPublish,
  extractTarballSafe,
  inspectTransitiveInstallScripts,
} from 'dsh-plugin-publish-check'
import { computePairedDelta, stats } from '../packages/dsh-plugin-bench/src/index.mjs'

const DEFAULT_CATALOG_URL = 'https://awesome-dsh-plugin.com/plugins.json'
const NPM_REGISTRY = 'https://registry.npmjs.org'
const NPM_DOWNLOADS_API = 'https://api.npmjs.org/downloads/point/last-month'
const COMPAT_PKG_PATH = fileURLToPath(
  new URL('../packages/dsh-plugin-compat/package.json', import.meta.url),
)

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

const USAGE = `用法: node scripts/ecosystem-audit.mjs [options]
  --catalog <url|path>       插件目录 JSON（默认 ${DEFAULT_CATALOG_URL}）
  --top <n>                  社区按 30 天下载量选取的前 N 个 npm 包（默认 30）
  --bench-limit <k>          阶段 B 最多实测的社区插件数（默认 18，另加 3 个作者对照包）
  --boot-rounds <N>          Web / SDK 启动随机区组交替轮次（默认 20）
  --warmup-turns <W>         每组对话前丢弃的热身轮数（默认 3）
  --turn-runs <M>            每个插件实测的稳态 Mock-LLM 对话总轮次（默认 30）
  --turn-blocks <B>          稳态对话与基线交替分组数（默认 3，即每组 M/B 轮）
  --skip-sdk-boot            跳过启动轮次中的 SDK 冷启动测量（默认同时测 Web 与 SDK）
  --skip-deps-tree           阶段 A 跳过传递依赖 postinstall 静态树扫描
  --install-timeout <ms>     单包安装超时毫秒（默认 90000）
  --boot-timeout <ms>        单次冷启动超时毫秒（默认 30000）
  --turn-timeout <ms>        单轮对话超时毫秒（默认 25000）
  --dsh-cli <path>           显式指定 dsh CLI 路径（Linux 默认自动探测 PATH 中的 dsh）
  --out <path>               输出 JSON 路径（默认 docs/report/data.json）
  --static-only              仅执行阶段 A（离线安全与静态体检）
  --refresh-static <path>    保留既有报告的 baseline 与 runtime，仅重跑全部包的静态与离线安全扫描
  --no-author                不附加作者对照包
  --help, -h                 显示此帮助`

function resolveDshCli(explicitCli) {
  if (explicitCli) return explicitCli
  if (process.env.DSH_CLI) return process.env.DSH_CLI
  if (process.platform === 'win32') return DEFAULT_DSH_CLI
  const found = spawnSync('which', ['dsh'], { encoding: 'utf8' })
  if (found.status === 0 && found.stdout.trim()) return found.stdout.trim().split(/\r?\n/)[0]
  const home = os.homedir()
  const candidates = [
    '/usr/local/bin/dsh',
    join(home, '.local', 'bin', 'dsh'),
    join(home, '.npm-global', 'bin', 'dsh'),
    join(home, '.pnpm-global', 'bin', 'dsh'),
  ]
  for (const c of candidates) {
    if (existsSync(c)) return c
  }
  return 'dsh'
}

function parseArgs(argv) {
  const opts = {
    help: false,
    catalog: DEFAULT_CATALOG_URL,
    top: 30,
    benchLimit: 18,
    bootRounds: 20,
    warmupTurns: 3,
    turnRuns: 30,
    turnBlocks: 3,
    skipSdkBoot: false,
    skipDepsTree: false,
    installTimeoutMs: 90000,
    bootTimeoutMs: 30000,
    turnTimeoutMs: 25000,
    dshCli: null,
    out: resolve('docs/report/data.json'),
    staticOnly: false,
    refreshStatic: null,
    includeAuthor: true,
  }
  const numKeys = {
    '--top': 'top',
    '--bench-limit': 'benchLimit',
    '--boot-rounds': 'bootRounds',
    '--baseline-runs': 'bootRounds',
    '--warmup-turns': 'warmupTurns',
    '--turn-runs': 'turnRuns',
    '--turn-blocks': 'turnBlocks',
    '--install-timeout': 'installTimeoutMs',
    '--boot-timeout': 'bootTimeoutMs',
    '--turn-timeout': 'turnTimeoutMs',
  }
  const strKeys = {
    '--catalog': 'catalog',
    '--dsh-cli': 'dshCli',
    '--out': 'out',
    '--refresh-static': 'refreshStatic',
  }
  const boolKeys = {
    '--help': 'help',
    '-h': 'help',
    '--static-only': 'staticOnly',
    '--skip-sdk-boot': 'skipSdkBoot',
    '--skip-deps-tree': 'skipDepsTree',
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (boolKeys[arg]) opts[boolKeys[arg]] = true
    else if (arg === '--no-author') opts.includeAuthor = false
    else if (numKeys[arg]) opts[numKeys[arg]] = Number(argv[++i])
    else if (strKeys[arg]) opts[strKeys[arg]] = argv[++i]
  }
  opts.dshCli = resolveDshCli(opts.dshCli)
  opts.out = resolve(opts.out)
  if (opts.refreshStatic) opts.refreshStatic = resolve(opts.refreshStatic)
  return opts
}

function round1(value) {
  return typeof value === 'number' && Number.isFinite(value) ? Number(value.toFixed(1)) : null
}

function captureLoadavg() {
  return os.loadavg().map((v) => Number(v.toFixed(2)))
}

function shuffleCopy(items) {
  const arr = [...items]
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1))
    const tmp = arr[i]
    arr[i] = arr[j]
    arr[j] = tmp
  }
  return arr
}

function splitTurnBlocks(totalTurns, blockCount) {
  const total = Math.max(1, Math.floor(totalTurns))
  const blocks = Math.max(1, Math.min(Math.floor(blockCount), total))
  const base = Math.floor(total / blocks)
  const rem = total % blocks
  return Array.from({ length: blocks }, (_, idx) => base + (idx < rem ? 1 : 0))
}

function slugify(pkgName) {
  return String(pkgName).replace(/[^a-zA-Z0-9._-]+/g, '__')
}

function encodePkgName(name) {
  return name.startsWith('@') ? '@' + encodeURIComponent(name.slice(1)) : encodeURIComponent(name)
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
  if (/^https?:\/\//i.test(source)) return fetchJson(source, 90000)
  return JSON.parse(await readFile(resolve(source), 'utf8'))
}

function buildNpmMeta(doc, ver) {
  const v = doc.versions[ver]
  const dist = v.dist || {}
  return {
    version: ver,
    publishedAt: (doc.time && doc.time[ver]) || null,
    tarballUrl: dist.tarball || null,
    registryUnpackedSize: dist.unpackedSize ?? null,
    registryBin: v.bin || null,
    npmVersion: v._npmVersion || null,
    integrity: dist.integrity || null,
    license: v.license || doc.license || null,
    description: v.description || doc.description || '',
  }
}

async function fetchNpmMeta(pkgName, exactVersion = null) {
  const url = `${NPM_REGISTRY}/${encodePkgName(pkgName)}`
  const doc = await fetchJson(url, 25000)
  const target =
    exactVersion && doc.versions?.[exactVersion] ? exactVersion : doc['dist-tags']?.latest
  if (!target || !doc.versions?.[target]) {
    throw new Error(`No matching version metadata for ${pkgName}@${exactVersion || 'latest'}`)
  }
  return buildNpmMeta(doc, target)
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
  if (opts.includeAuthor) await appendAuthorControls(selected, byName, catalog.updated)
  return { selected, skipped, totalNpmInCatalog: ranked.length }
}

function inspectPatchFile(pkgDir, patchRel) {
  if (!patchRel) {
    return { patchPath: null, hasPatchFile: false, patchEntryCount: 0, patchTargets: [] }
  }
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
  for (const e of readdirSync(extractDir, { withFileTypes: true })) {
    if (e.isDirectory() && existsSync(join(extractDir, e.name, 'package.json'))) {
      return join(extractDir, e.name)
    }
  }
  return extractDir
}

function computeStaticStatus(publish, hasDshBundle, sec, transitive) {
  if (publish.errors.length > 0) return 'fail'
  const hasTransitiveIssue = Boolean(
    transitive &&
    (transitive.hits.length > 0 ||
      transitive.truncated ||
      (Array.isArray(transitive.errors) && transitive.errors.length > 0)),
  )
  if (publish.warnings.length > 0 || !hasDshBundle || sec.risk !== 'none' || hasTransitiveIssue) {
    return 'warn'
  }
  return 'pass'
}

async function auditTarballStatic(item, scratchHome, opts) {
  const extractDir = join(scratchHome, slugify(item.npm))
  await mkdir(extractDir, { recursive: true })

  const res = await fetch(item.meta.tarballUrl, { signal: AbortSignal.timeout(60000) })
  if (!res.ok) throw new Error(`Tarball HTTP ${res.status}`)
  const buf = Buffer.from(await res.arrayBuffer())
  const extracted = extractTarballSafe(buf, extractDir)

  const pkgDir = resolveExtractedPkgDir(extractDir)
  const pkg = JSON.parse(await readFile(join(pkgDir, 'package.json'), 'utf8'))
  const publish = checkPublish(pkgDir, { pack: false, security: true, isExtractedTarball: true })
  const sec = publish.security
  const transitive = opts.skipDepsTree
    ? null
    : await inspectTransitiveInstallScripts(pkg, {
        maxDepth: 4,
        maxPackages: 60,
        concurrency: 6,
        timeoutMs: 12000,
      })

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

  return {
    version: item.meta.version,
    publishedAt: item.meta.publishedAt,
    tarballBytes: buf.length,
    unpackedBytes: sec.unpackedBytes,
    registryUnpackedSize: item.meta.registryUnpackedSize,
    fileCount: sec.fileCount,
    largestFiles: sec.largestFiles,
    hasSourceMap: sec.hasSourceMap,
    hasNodeModulesInTarball: sec.hasNodeModulesInTarball,
    nativeBinaries: sec.nativeBinaries.map((b) => b.path),
    nativeBinaryDetails: sec.nativeBinaries,
    disguisedBinaries: sec.nativeBinaries.filter((b) => b.disguised),
    wasmFiles: sec.wasmFiles,
    scriptExecutables: sec.scriptExecutables,
    skippedSymlinks: extracted.skippedSymlinks,
    depCount: deps.length,
    deps,
    peerDepCount: Object.keys(pkg.peerDependencies || {}).length,
    optionalDepCount: Object.keys(pkg.optionalDependencies || {}).length,
    hasDshBundle,
    ...patchInfo,
    hasClientDeclared,
    clientEntry,
    hasClientFile,
    securityRisk: sec.risk,
    installScripts: sec.installScripts,
    prepareScript: sec.prepareScript,
    securityFindings: sec.findings,
    nativeBuild: {
      risk: sec.risk,
      hasInstallScript: sec.hasInstallScript,
      lifecycleScripts: sec.lifecycleScripts,
      highRiskDeps: sec.highRiskDeps,
      mediumRiskDeps: sec.mediumRiskDeps,
      nativeDeps: sec.nativeDeps,
      hasNativeScriptRef: sec.hasNativeScriptRef,
    },
    transitiveInstallScripts: transitive
      ? {
          scannedCount: transitive.scannedCount,
          maxDepthReached: transitive.maxDepthReached,
          truncated: transitive.truncated,
          hitCount: transitive.hits.length,
          hits: transitive.hits,
          errorCount: transitive.errors.length,
        }
      : null,
    publishCheck: {
      errorCount: publish.errors.length,
      warningCount: publish.warnings.length,
      errors: publish.errors,
      warnings: publish.warnings,
      issues: publish.checks
        .filter((c) => c.status !== 'ok')
        .map((c) => ({ status: c.status, name: c.name, detail: c.detail, fix: c.fix })),
    },
    staticStatus: computeStaticStatus(publish, hasDshBundle, sec, transitive),
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function releaseProtectedHome(entry) {
  if (process.platform === 'win32') await sleep(600)
  try {
    const first = await safeRemoveHome(entry.home, { reason: entry.reason })
    if (!first.removed && !first.skipped && process.platform === 'win32') {
      await sleep(1200)
      await safeRemoveHome(entry.home, { reason: `${entry.reason}-retry` }).catch(() => {})
    }
  } catch (err) {
    console.error(`[audit][cleanup-warn] ${entry.reason}: ${String(err.message || err)}`)
  } finally {
    if (typeof entry.releaseSlot === 'function') {
      await entry.releaseSlot().catch(() => {})
    }
  }
}

async function withProtectedHome(kind, reason, fn) {
  const home = await createTempHome(kind)
  let releaseSlot = null
  try {
    releaseSlot = await acquireSlot({ slots: 0, home })
    return await fn(home)
  } finally {
    await releaseProtectedHome({ home, releaseSlot, reason })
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

function spawnDsh(dshCli, args, { env, cwd, stdio }) {
  if (process.platform === 'win32') {
    return spawn(quoteCmd(dshCli, args), { shell: true, env, cwd, stdio })
  }
  return spawn(dshCli, args, { env, cwd, stdio, detached: true })
}

function runDshAsync(dshCli, args, { env, cwd, timeoutMs = 60000 }) {
  return new Promise((resolveRun) => {
    const t0 = performance.now()
    const child = spawnDsh(dshCli, args, { env, cwd, stdio: ['ignore', 'pipe', 'pipe'] })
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
  const child = spawnDsh(dshCli, args, { env, cwd, stdio: ['ignore', 'pipe', 'pipe'] })
  let log = ''
  try {
    const bootMs = await new Promise((resolveBoot, rejectBoot) => {
      let done = false
      const finish = (fn, val) => {
        if (done) return
        done = true
        clearTimeout(timer)
        fn(val)
      }
      const timer = setTimeout(
        () => finish(rejectBoot, new Error(`web boot timeout (${timeoutMs}ms)`)),
        timeoutMs,
      )
      const onData = (chunk) => {
        log += String(chunk)
        if (/dsh web:\s*http:\/\/\S+/.test(log)) finish(resolveBoot, round1(performance.now() - t0))
      }
      child.stdout?.on('data', onData)
      child.stderr?.on('data', onData)
      child.once('error', (err) => finish(rejectBoot, err))
      child.once('exit', (code) => finish(rejectBoot, new Error(`web exited early (${code})`)))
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
      error: `${String(err.message || err)} | ${log.trim().slice(-300)}`,
      runtimeErrors: [],
    }
  } finally {
    await killChild(child)
  }
}

function extractTurnEvent(msg) {
  const params = msg.params || {}
  const event = params.event || msg.event || {}
  return {
    type: msg.type || event.type || params.type || null,
    sid: params.sessionId || msg.sessionId || params.session?.id || null,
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
  const child = spawnDsh(dshCli, ['--profile', profileName], {
    env,
    cwd,
    stdio: ['pipe', 'pipe', 'pipe'],
  })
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

async function measureSdkColdBoot(dshCli, profileName, env, workDir, timeoutMs) {
  const t0 = performance.now()
  const sdk = createSdkClient(dshCli, profileName, env, workDir)
  try {
    const init = await sdk.request(
      'initialize',
      { provider: 'mock', model: 'mock/echo', cwd: workDir },
      timeoutMs,
    )
    if (init.error) {
      return {
        ok: false,
        bootMs: null,
        error: `initialize: ${init.error.message} | ${sdk.stderr().trim().slice(-200)}`,
      }
    }
    return { ok: true, bootMs: round1(performance.now() - t0), error: null }
  } finally {
    await sdk.close()
  }
}

async function runSdkTurnBlock(subject, blockIdx, blockSize, mock, opts) {
  const sdk = createSdkClient(opts.dshCli, 'bench-sdk', subject.env, subject.workDir)
  const measured = []
  const beforeReqs = mock.requests.length
  try {
    const init = await sdk.request(
      'initialize',
      { provider: 'mock', model: 'mock/echo', cwd: subject.workDir },
      opts.bootTimeoutMs,
    )
    if (init.error) {
      return { ok: false, turnsMs: [], mockRequests: 0, error: `initialize: ${init.error.message}` }
    }
    const total = opts.warmupTurns + blockSize
    for (let i = 1; i <= total; i += 1) {
      const sid = `bench-b${blockIdx}-t${i}-${process.pid}`
      const donePromise = sdk.waitTurnEnd(sid, opts.turnTimeoutMs)
      const tp0 = performance.now()
      const pr = await sdk.request(
        'session/prompt',
        {
          sessionId: sid,
          cwd: subject.workDir,
          contentBlocks: [{ type: 'text', text: `benchmark block ${blockIdx} turn ${i}` }],
        },
        opts.turnTimeoutMs,
      )
      if (pr.error) {
        return {
          ok: false,
          turnsMs: measured,
          mockRequests: mock.requests.length - beforeReqs,
          error: `prompt(${i}): ${pr.error.message}`,
        }
      }
      const end = await donePromise
      if (end.error) {
        return {
          ok: false,
          turnsMs: measured,
          mockRequests: mock.requests.length - beforeReqs,
          error: `turn(${i}): ${end.error}`,
        }
      }
      if (i > opts.warmupTurns) measured.push(round1(performance.now() - tp0))
    }
    return {
      ok: true,
      turnsMs: measured,
      mockRequests: mock.requests.length - beforeReqs,
      error: null,
    }
  } finally {
    await sdk.close()
  }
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
  return (primary.length ? primary : lines).slice(0, 4).join(' | ').slice(0, 520)
}

async function provisionSubject({
  id,
  spec,
  pluginName,
  record,
  storeHome,
  mock,
  opts,
  cleanupList,
}) {
  const home = await createTempHome('bench')
  const cleanupEntry = { home, releaseSlot: null, reason: `bench-${slugify(id)}` }
  cleanupList.push(cleanupEntry)
  cleanupEntry.releaseSlot = await acquireSlot({ slots: 0, home })
  const env = buildIsolatedEnv(home, storeHome, mock.url)
  const workDir = join(home, 'work')
  await seedWorkspace(home)
  await mkdir(workDir, { recursive: true })

  const baseState = {
    id,
    spec,
    pluginName,
    record,
    home,
    env,
    workDir,
    installOk: false,
    installMs: null,
    pnpmIgnoredBuilds: false,
    installError: null,
    fileCheckIssues: [],
    fileCheckNotes: [],
    webDumpOk: false,
    webDumpLines: 0,
    webDumpWarnings: [],
    sdkInstallOk: false,
    sdkDumpOk: false,
    sdkDumpWarnings: [],
    sdkError: null,
    webBootByRound: [],
    webBootErrors: [],
    webRuntimeErrors: [],
    sdkBootByRound: [],
    sdkBootErrors: [],
    turnsMs: [],
    turnSlotsMs: [],
    turnErrors: [],
    mockRequests: 0,
  }

  const webInit = await runDshAsync(
    opts.dshCli,
    ['--profile', 'bench-web', '--from-default-profile', 'web', '--dump-config'],
    { env, cwd: home, timeoutMs: opts.bootTimeoutMs },
  )
  if (webInit.code !== 0) {
    baseState.installError = `web profile init failed: ${webInit.stderr.slice(-300)}`
    return baseState
  }
  if (spec) {
    const addRes = await runDshAsync(
      opts.dshCli,
      ['plugin', '--profile', 'bench-web', 'add', spec],
      { env, cwd: home, timeoutMs: opts.installTimeoutMs },
    )
    baseState.installMs = addRes.ms
    const combined = `${addRes.stdout}\n${addRes.stderr}`
    baseState.pnpmIgnoredBuilds = /ERR_PNPM_IGNORED_BUILDS|Ignored build scripts/i.test(combined)
    if (addRes.code !== 0) {
      baseState.installError = compactError(addRes, combined)
      return baseState
    }
    const fc = runFileChecks(join(home, 'profiles', 'bench-web'), { plugin: pluginName })
    baseState.fileCheckIssues = fc.issues
    baseState.fileCheckNotes = fc.notes
  }
  baseState.installOk = true

  const webDump = await runDshAsync(opts.dshCli, ['--profile', 'bench-web', '--dump-config'], {
    env,
    cwd: home,
    timeoutMs: opts.bootTimeoutMs,
  })
  baseState.webDumpOk = webDump.code === 0
  baseState.webDumpLines = webDump.stdout.split('\n').length
  baseState.webDumpWarnings = extractWarnings(webDump)
  await writeFile(join(home, 'profiles', 'bench-web', 'cordis.patch.yml'), mockPatch(mock.url))

  await provisionSdkProfile(baseState, opts, mock)
  return baseState
}

async function provisionSdkProfile(subject, opts, mock) {
  const sdkInit = await runDshAsync(
    opts.dshCli,
    ['--profile', 'bench-sdk', '--from-default-profile', 'sdk', '--dump-config'],
    { env: subject.env, cwd: subject.home, timeoutMs: opts.bootTimeoutMs },
  )
  if (sdkInit.code !== 0) {
    subject.sdkError = `sdk profile init failed: ${sdkInit.stderr.slice(-200)}`
    return
  }
  if (subject.spec) {
    const addSdk = await runDshAsync(
      opts.dshCli,
      ['plugin', '--profile', 'bench-sdk', 'add', subject.spec],
      { env: subject.env, cwd: subject.home, timeoutMs: opts.installTimeoutMs },
    )
    if (addSdk.code !== 0) {
      subject.sdkError = compactError(addSdk, `${addSdk.stdout}\n${addSdk.stderr}`)
      return
    }
  }
  subject.sdkInstallOk = true
  const sdkDump = await runDshAsync(opts.dshCli, ['--profile', 'bench-sdk', '--dump-config'], {
    env: subject.env,
    cwd: subject.home,
    timeoutMs: opts.bootTimeoutMs,
  })
  subject.sdkDumpOk = sdkDump.code === 0
  subject.sdkDumpWarnings = extractWarnings(sdkDump)
  await writeFile(
    join(subject.home, 'profiles', 'bench-sdk', 'cordis.patch.yml'),
    mockPatch(mock.url),
  )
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
    if (r.static?.securityRisk === 'high' || r.static?.nativeBuild?.risk === 'high') {
      excluded.push({
        npm: r.npm,
        rank: r.rank,
        reason: 'high native-build / binary / install-script risk (excluded from auto install)',
      })
      continue
    }
    const communityPicked = candidates.filter((c) => !c.authorRepo).length
    if (communityPicked < benchLimit) candidates.push(r)
  }
  return { candidates, excluded }
}

function alignedPairedDelta(candArr, baseArr, minNoiseFloorMs) {
  const candPaired = []
  const basePaired = []
  const n = Math.min(candArr.length, baseArr.length)
  for (let i = 0; i < n; i += 1) {
    if (typeof candArr[i] === 'number' && typeof baseArr[i] === 'number') {
      candPaired.push(candArr[i])
      basePaired.push(baseArr[i])
    }
  }
  if (!candPaired.length) return null
  return computePairedDelta(candPaired, basePaired, { minNoiseFloorMs })
}

function recordWebBootSample(sub, round, res) {
  sub.webBootByRound.push(res.ok ? res.bootMs : null)
  if (!res.ok && res.error) sub.webBootErrors.push(`r${round}: ${res.error}`)
  for (const e of res.runtimeErrors || []) {
    if (sub.webRuntimeErrors.length < 8 && !sub.webRuntimeErrors.includes(e)) {
      sub.webRuntimeErrors.push(e)
    }
  }
}

async function runSingleBootRound(round, webSubjects, sdkSubjects, opts) {
  const loadBefore = captureLoadavg()
  for (const sub of shuffleCopy(webSubjects)) {
    const res = await measureWebBoot(
      opts.dshCli,
      'bench-web',
      sub.env,
      sub.home,
      opts.bootTimeoutMs,
    )
    recordWebBootSample(sub, round, res)
  }
  for (const sub of shuffleCopy(sdkSubjects)) {
    const res = await measureSdkColdBoot(
      opts.dshCli,
      'bench-sdk',
      sub.env,
      sub.workDir,
      opts.bootTimeoutMs,
    )
    sub.sdkBootByRound.push(res.ok ? res.bootMs : null)
    if (!res.ok && res.error) sub.sdkBootErrors.push(`r${round}: ${res.error}`)
  }
  return { round, loadBefore, loadAfter: captureLoadavg() }
}

async function runInterleavedBootRounds(baselineSub, pluginSubs, opts) {
  const webSubjects = [baselineSub, ...pluginSubs.filter((s) => s.installOk)]
  const sdkSubjects = opts.skipSdkBoot
    ? []
    : [baselineSub, ...pluginSubs.filter((s) => s.sdkInstallOk)]
  const telemetry = []

  for (let round = 1; round <= opts.bootRounds; round += 1) {
    const row = await runSingleBootRound(round, webSubjects, sdkSubjects, opts)
    telemetry.push(row)
    const bWeb = baselineSub.webBootByRound[round - 1]
    const bSdk = baselineSub.sdkBootByRound[round - 1]
    const sdkLabel = opts.skipSdkBoot ? 'skip' : `${bSdk ?? 'FAIL'}ms`
    console.log(
      `[boot ${round}/${opts.bootRounds}] load=${row.loadBefore[0]}->${row.loadAfter[0]} baseWeb=${bWeb ?? 'FAIL'}ms baseSdk=${sdkLabel}`,
    )
  }
  return telemetry
}

async function runInterleavedTurnBlocks(baselineSub, pluginSubs, mock, opts) {
  const subjects = [baselineSub, ...pluginSubs.filter((s) => s.sdkInstallOk)]
  const blockSizes = splitTurnBlocks(opts.turnRuns, opts.turnBlocks)
  const blockTelemetry = []

  for (let b = 0; b < blockSizes.length; b += 1) {
    const size = blockSizes[b]
    const loadBefore = captureLoadavg()
    const order = shuffleCopy(subjects)
    for (const sub of order) {
      const res = await runSdkTurnBlock(sub, b + 1, size, mock, opts)
      sub.turnsMs.push(...res.turnsMs)
      for (let t = 0; t < size; t += 1) {
        sub.turnSlotsMs.push(t < res.turnsMs.length ? res.turnsMs[t] : null)
      }
      sub.mockRequests += res.mockRequests
      if (!res.ok && res.error) sub.turnErrors.push(`b${b + 1}: ${res.error}`)
    }
    const loadAfter = captureLoadavg()
    blockTelemetry.push({ block: b + 1, turns: size, loadBefore, loadAfter })
    const bStats = stats(baselineSub.turnsMs)
    console.log(
      `[turns block ${b + 1}/${blockSizes.length}] (+${size} steady, warmup=${opts.warmupTurns}) load=${loadBefore[0]}->${loadAfter[0]} baseTurnP50=${bStats.p50Ms ?? 'FAIL'}ms`,
    )
  }
  return { blockSizes, blockTelemetry }
}

function unpackDeltaFields(prefix, delta) {
  return {
    [`${prefix}DeltaMeanMs`]: delta ? delta.meanMs : null,
    [`${prefix}DeltaP50Ms`]: delta ? delta.p50Ms : null,
    [`${prefix}DeltaMs`]: delta ? delta.p50Ms : null,
    [`${prefix}Significant`]: Boolean(delta && delta.significant),
    [`${prefix}PairedDelta`]: delta,
  }
}

function finalizePluginRuntime(sub, baselineSub, opts) {
  const webVals = sub.webBootByRound.filter((v) => typeof v === 'number')
  const sdkVals = sub.sdkBootByRound.filter((v) => typeof v === 'number')
  const webBootStats = stats(webVals)
  const sdkBootStats = stats(sdkVals)
  const turnStats = stats(sub.turnsMs)
  const webDelta = alignedPairedDelta(sub.webBootByRound, baselineSub.webBootByRound, 15)
  const sdkDelta = opts.skipSdkBoot
    ? null
    : alignedPairedDelta(sub.sdkBootByRound, baselineSub.sdkBootByRound, 15)
  const turnDelta = alignedPairedDelta(sub.turnSlotsMs, baselineSub.turnSlotsMs, 10)
  const sdkErr = sub.sdkError || sub.sdkBootErrors[0] || sub.turnErrors[0] || null

  return {
    tested: true,
    installOk: sub.installOk,
    installMs: sub.installMs,
    pnpmIgnoredBuilds: sub.pnpmIgnoredBuilds,
    installError: sub.installError,
    fileCheckIssues: sub.fileCheckIssues,
    fileCheckNotes: sub.fileCheckNotes,
    webDumpOk: sub.webDumpOk,
    webDumpLines: sub.webDumpLines,
    webDumpWarnings: sub.webDumpWarnings,
    webBootOk: sub.installOk && webVals.length > 0,
    webBootMs: webBootStats.p50Ms,
    webBootStats,
    webBootSamplesMs: sub.webBootByRound,
    webBootError: sub.webBootErrors[0] || null,
    webRuntimeErrors: sub.webRuntimeErrors,
    ...unpackDeltaFields('webBoot', webDelta),
    sdkInstallOk: sub.sdkInstallOk,
    sdkDumpOk: sub.sdkDumpOk,
    sdkDumpWarnings: sub.sdkDumpWarnings,
    sdkBootOk: sub.sdkInstallOk && (opts.skipSdkBoot || sdkVals.length > 0),
    sdkBootMs: sdkBootStats.p50Ms,
    sdkBootStats,
    sdkBootSamplesMs: sub.sdkBootByRound,
    ...unpackDeltaFields('sdkBoot', sdkDelta),
    turnOk: sub.sdkInstallOk && sub.turnsMs.length > 0 && sub.turnErrors.length === 0,
    turnsMs: sub.turnsMs,
    turnP50Ms: turnStats.p50Ms,
    turnMaxMs: turnStats.maxMs,
    turnStats,
    ...unpackDeltaFields('turn', turnDelta),
    mockRequests: sub.mockRequests,
    sdkError: sdkErr,
  }
}

async function runStageB(records, opts) {
  return withProtectedHome('pnpmstore', 'pnpm-store-cleanup', async (storeHome) => {
    const cleanupList = []
    const mock = await startMockServer({ port: 0, sequence: ['success'], successText: 'OK_BENCH' })
    const loadavgStart = captureLoadavg()
    try {
      const { candidates, excluded } = selectRuntimeCandidates(records, opts.benchLimit)
      console.log(
        `[stage-B] provisioning _baseline + ${candidates.length} plugins (bootRounds=${opts.bootRounds}, warmup=${opts.warmupTurns}, turns=${opts.turnRuns})`,
      )
      const baselineSub = await provisionSubject({
        id: '_baseline',
        spec: null,
        pluginName: null,
        record: null,
        storeHome,
        mock,
        opts,
        cleanupList,
      })
      if (!baselineSub.installOk) {
        throw new Error(`Baseline profile init failed: ${baselineSub.installError}`)
      }

      const pluginSubs = []
      for (let i = 0; i < candidates.length; i += 1) {
        const rec = candidates[i]
        const spec = `${rec.npm}@${rec.static.version}`
        console.log(`[install ${i + 1}/${candidates.length}] ${spec}`)
        const sub = await provisionSubject({
          id: rec.npm,
          spec,
          pluginName: rec.npm,
          record: rec,
          storeHome,
          mock,
          opts,
          cleanupList,
        })
        console.log(
          sub.installOk
            ? `  -> install=OK (${sub.installMs}ms) sdk=${sub.sdkInstallOk ? 'OK' : 'FAIL'} webWarn=${sub.webDumpWarnings.length}`
            : `  -> install=FAIL (${sub.installMs}ms) ${sub.installError}`,
        )
        pluginSubs.push(sub)
      }

      const bootTelemetry = await runInterleavedBootRounds(baselineSub, pluginSubs, opts)
      const turnMeta = await runInterleavedTurnBlocks(baselineSub, pluginSubs, mock, opts)

      for (const sub of pluginSubs) {
        sub.record.runtime = finalizePluginRuntime(sub, baselineSub, opts)
      }

      const webBootStats = stats(baselineSub.webBootByRound.filter((v) => typeof v === 'number'))
      const sdkBootStats = stats(baselineSub.sdkBootByRound.filter((v) => typeof v === 'number'))
      const turnStats = stats(baselineSub.turnsMs)
      const baseline = {
        design: 'randomized-block-interleaved',
        bootRounds: opts.bootRounds,
        warmupTurns: opts.warmupTurns,
        turnRuns: opts.turnRuns,
        turnBlocks: turnMeta.blockSizes,
        webBootMs: webBootStats.p50Ms,
        sdkBootMs: sdkBootStats.p50Ms,
        turnP50Ms: turnStats.p50Ms,
        turnMaxMs: turnStats.maxMs,
        webBootStats,
        sdkBootStats,
        turnStats,
        webBootSamplesMs: baselineSub.webBootByRound,
        sdkBootSamplesMs: baselineSub.sdkBootByRound,
        turnsMs: baselineSub.turnsMs,
        webDumpWarnings: baselineSub.webDumpWarnings.length,
        sdkDumpWarnings: baselineSub.sdkDumpWarnings.length,
        bootTelemetry,
        turnTelemetry: turnMeta.blockTelemetry,
        hostTelemetry: {
          platform: os.platform(),
          arch: os.arch(),
          cpuModel: os.cpus()[0]?.model || 'unknown',
          cpuCores: os.cpus().length,
          loadavgBefore: loadavgStart,
          loadavgAfter: captureLoadavg(),
        },
      }
      return { baseline, excludedFromRuntime: excluded }
    } finally {
      await mock.close().catch(() => {})
      for (const entry of cleanupList) await releaseProtectedHome(entry)
    }
  })
}

async function runStageA(selected, opts) {
  return withProtectedHome('staticaudit', 'static-audit-complete', async (scratchHome) => {
    const records = []
    for (let i = 0; i < selected.length; i += 1) {
      const item = selected[i]
      const tag = item.authorRepo ? 'author' : `#${item.rank}`
      console.log(`[stage-A ${i + 1}/${selected.length}] ${tag} ${item.npm}@${item.meta.version}`)
      try {
        const staticAudit = await auditTarballStatic(item, scratchHome, opts)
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

function summarizeReport(records, baseline) {
  const community = records.filter((r) => !r.authorRepo)
  const author = records.filter((r) => r.authorRepo)
  const benchCommunity = community.filter((r) => r.runtime?.tested)
  const benchAll = records.filter((r) => r.runtime?.tested)
  const unpackedKBs = community.map((r) => (r.static?.unpackedBytes ?? 0) / 1024)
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
    highNativeRiskCommunity: community.filter(
      (r) => (r.static?.securityRisk || r.static?.nativeBuild?.risk) === 'high',
    ).length,
    nativeBinaryPackagesCommunity: community.filter(
      (r) => (r.static?.nativeBinaries || []).length > 0,
    ).length,
    disguisedBinaryPackagesCommunity: community.filter(
      (r) => (r.static?.disguisedBinaries || []).length > 0,
    ).length,
    wasmPackagesCommunity: community.filter((r) => (r.static?.wasmFiles || []).length > 0).length,
    scriptExecutablePackagesCommunity: community.filter(
      (r) => (r.static?.scriptExecutables || []).length > 0,
    ).length,
    transitiveInstallScriptPackagesCommunity: community.filter(
      (r) => (r.static?.transitiveInstallScripts?.hitCount || 0) > 0,
    ).length,
    bundledNodeModulesCommunity: community.filter((r) => r.static?.hasNodeModulesInTarball).length,
    sourceMapCommunity: community.filter((r) => r.static?.hasSourceMap).length,
    zeroDepCommunity: community.filter((r) => r.static?.depCount === 0).length,
    medianUnpackedKBCommunity: round1(stats(unpackedKBs).p50Ms),
    runtimeTestedTotal: benchAll.length,
    runtimeTestedCommunity: benchCommunity.length,
    runtimeInstallOkTotal: benchAll.filter((r) => r.runtime?.installOk).length,
    runtimeWebBootOkTotal: benchAll.filter((r) => r.runtime?.webBootOk).length,
    runtimeTurnOkTotal: benchAll.filter((r) => r.runtime?.turnOk).length,
    significantWebBootSlowdownTotal: benchAll.filter((r) => r.runtime?.webBootSignificant).length,
    significantTurnSlowdownTotal: benchAll.filter((r) => r.runtime?.turnSignificant).length,
    baselineWebBootMs: baseline?.webBootMs ?? null,
    baselineSdkBootMs: baseline?.sdkBootMs ?? null,
    baselineTurnP50Ms: baseline?.turnP50Ms ?? null,
  }
}

function resolveCompatSnapshot(fallbackVersion = null) {
  const compatPkg = JSON.parse(readFileSync(COMPAT_PKG_PATH, 'utf8'))
  const testedOn = compatPkg.dshTestedOn || []
  const enginesRange = compatPkg.engines?.dsh || null
  const verdict = fallbackVersion && testedOn.includes(fallbackVersion) ? 'OK' : 'UNKNOWN'
  return { version: fallbackVersion, verdict, enginesRange, testedOn }
}

async function runRefreshStatic(opts) {
  const existing = JSON.parse(await readFile(opts.refreshStatic, 'utf8'))
  const compat = resolveCompatSnapshot(existing.environment?.dshVersion || null)
  const items = []
  for (const p of existing.plugins || []) {
    const meta = await fetchNpmMeta(p.npm, p.static?.version || null)
    items.push({ ...p, meta })
  }
  const refreshed = await runStageA(items, opts)
  const runtimeByNpm = new Map((existing.plugins || []).map((p) => [p.npm, p.runtime]))
  for (const rec of refreshed) {
    rec.runtime = runtimeByNpm.get(rec.npm) || { tested: false }
  }
  const report = {
    ...existing,
    schemaVersion: 2,
    generatedAt: new Date().toISOString(),
    environment: {
      ...existing.environment,
      dshCompatVerdict: compat.verdict,
      dshCompatEngines: compat.enginesRange,
      dshCompatTestedOn: compat.testedOn,
    },
    summary: summarizeReport(refreshed, existing.baseline),
    plugins: refreshed,
  }
  await mkdir(dirname(opts.out), { recursive: true })
  await writeFile(opts.out, JSON.stringify(report, null, 2) + '\n', 'utf8')
  console.log(`[audit] refreshed static security data (${refreshed.length} pkgs) -> ${opts.out}`)
}

async function main() {
  process.env.ELECTRON_RUN_AS_NODE = '1'
  const opts = parseArgs(process.argv.slice(2))
  if (opts.help) {
    console.log(USAGE)
    return
  }
  if (opts.refreshStatic) {
    await runRefreshStatic(opts)
    return
  }

  console.log(`[audit] loading catalog from ${opts.catalog}`)
  const catalog = await loadCatalog(opts.catalog)
  const { selected, skipped, totalNpmInCatalog } = await selectSample(catalog, opts)
  console.log(
    `[audit] selected ${selected.length} packages (top=${opts.top}, skipped=${skipped.length})`,
  )

  const compat = opts.staticOnly
    ? resolveCompatSnapshot(null)
    : compatCheck({ dshCli: opts.dshCli, profile: 'web' })
  console.log(`[audit] DSH version=${compat.version} compatVerdict=${compat.verdict}`)

  const records = await runStageA(selected, opts)
  let baseline = null
  let excludedFromRuntime = []
  if (!opts.staticOnly) {
    const stageB = await runStageB(records, opts)
    baseline = stageB.baseline
    excludedFromRuntime = stageB.excludedFromRuntime
  }

  const report = {
    schemaVersion: 2,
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
      design: opts.staticOnly ? 'static-only' : 'randomized-block-interleaved',
      topN: opts.top,
      benchLimitCommunity: opts.benchLimit,
      bootRounds: opts.bootRounds,
      warmupTurns: opts.warmupTurns,
      turnRunsPerInstance: opts.turnRuns,
      turnBlocks: opts.turnBlocks,
      skipSdkBoot: opts.skipSdkBoot,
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
