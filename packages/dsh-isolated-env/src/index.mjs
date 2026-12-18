// dsh-isolated-env：一行起一个隔离的 DSH 环境（开发者/测试/CI 复用）。
// 临时 DSH_HOME + 从 shipped `web` 模板建 profile + 按插件 package.json 接线(junction+bundles)
// + 注入 mock provider + seed 默认工作区 + 起 dsh web + 抓 token URL；stop() 清理。
//
// 硬约束：不 vendor harness、不依赖 DSH 源码树（只用安装版 CLI）；每次独立 DSH_HOME + 随机端口，
// 多项目/并行互不污染。
import { spawn } from 'node:child_process'
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  rm,
  readdir,
  stat,
  lstat,
  rename,
  realpath,
  unlink,
  rmdir,
} from 'node:fs/promises'
import { realpathSync } from 'node:fs'
import os, { tmpdir } from 'node:os'
import { join, dirname, resolve, parse, basename } from 'node:path'
import { randomUUID } from 'node:crypto'
import net from 'node:net'
import { assertFetchAllowedPort, isFetchBadPort } from 'dsh-llm-mock'

/** 默认安装版 dsh CLI；可用 DSH_CLI 覆盖。不内置任何机器绝对路径。 */
export const DEFAULT_DSH_CLI =
  process.env.DSH_CLI || (process.platform === 'win32' ? 'dsh.cmd' : 'dsh')

const FREE_PORT_MAX_ATTEMPTS = 5

/** 预留一个 loopback 端口再释放；Fetch bad port 直接丢弃，最多尝试 5 次。 */
export async function freePort() {
  let lastBadPort
  for (let attempt = 1; attempt <= FREE_PORT_MAX_ATTEMPTS; attempt += 1) {
    const srv = net.createServer()
    await new Promise((resolve, reject) => {
      srv.once('error', reject)
      srv.listen(0, '127.0.0.1', resolve)
    })
    const port = srv.address().port
    await new Promise((resolve, reject) => srv.close((e) => (e ? reject(e) : resolve())))
    if (!isFetchBadPort(port)) return port
    lastBadPort = port
  }
  throw new Error(
    `freePort 连续 ${FREE_PORT_MAX_ATTEMPTS} 次取得 Fetch bad port（最后为 ${lastBadPort}）；请重试`,
  )
}

function baseEnv(dshHome) {
  return {
    ...process.env,
    DSH_HOME: dshHome,
    DSH_AGENTS_HOME: join(dshHome, '.agents'),
    DSH_TELEMETRY_DISABLED: '1',
    MOCK_KEY: 'dummy',
  }
}

function toCmdline(cmd, args) {
  const q = (s) => (/\s/.test(s) ? `"${s}"` : s)
  return [q(cmd), ...args.map(q)].join(' ')
}

function spawnCmd(cmd, args, opts) {
  if (process.platform === 'win32') return spawn(toCmdline(cmd, args), { ...opts, shell: true })
  return spawn(cmd, args, opts)
}

function run(cmd, args, opts) {
  return new Promise((resolve, reject) => {
    const child = spawnCmd(cmd, args, opts)
    let out = ''
    child.stdout?.on('data', (d) => (out += d))
    child.stderr?.on('data', (d) => (out += d))
    child.once('error', reject)
    child.once('exit', (code) => resolve({ code, out }))
  })
}

/** 杀掉子进程（Windows 杀进程树；POSIX 杀进程组）。正常 stop 与启动失败兜底共用。 */
export async function killChild(child) {
  if (!child || child.pid === undefined) return
  if (process.platform === 'win32') {
    await run('taskkill', ['/PID', String(child.pid), '/T', '/F'], {}).catch(() => {})
  } else {
    try {
      process.kill(-child.pid, 'SIGKILL')
    } catch {
      try {
        child.kill('SIGKILL')
      } catch {}
    }
  }
}

/** 当前已 spawn、尚未 stop 的子进程 → 其 home 与所有权（用于信号/在途兜底回收）。 */
const activeChildren = new Map()

/**
 * 杀掉所有在途实例的子进程，并（仅对自建 home）连带清理目录。
 * 解决两件事：① startInstance 尚未返回时收到 SIGINT 的窗口泄漏；② 强杀后临时 home 残留。
 */
export async function killActiveInstances({ keepHomes = false } = {}) {
  const entries = [...activeChildren.entries()]
  activeChildren.clear()
  const results = []
  for (const [child, meta] of entries) {
    try {
      await killChild(child)
      if (keepHomes) results.push({ removed: false, skipped: true, reason: 'keep-homes' })
      else results.push(await cleanupAfterChild(child, meta.home, meta.own, meta.keepHome))
    } catch (e) {
      // 单项失败必须可见，但不能中断后续 child 的 kill/cleanup。
      results.push({ removed: false, error: String((e && e.message) || e) })
    }
  }
  return results
}

/** 销毁流、按所有权删 home（失败路径与 stop 共用），并返回 safeRemoveHome 风格结果。 */
async function cleanupAfterChild(child, dshHome, ownHome, keepHome) {
  try {
    child.stdout?.destroy()
    child.stderr?.destroy()
    child.unref?.()
  } catch {}
  if (keepHome) {
    // 保留 = 用户要留：登记为用户资产，避免下一次 sweep（任何进程）把它当残留删掉。
    await registerUserHome(dshHome)
    return { removed: false, skipped: true, reason: 'keep-home' }
  }
  if (shouldRemoveHome({ ownHome, keepHome })) {
    // 安全删除：先位置断言 + 列目录，再删；失败结果原样交给调用方。
    return safeRemoveHome(dshHome, { reason: 'instance-child-cleanup' })
  }
  return { removed: false, skipped: true, reason: 'user-home' }
}

/** 启动原错误不能被清理/释放异常覆盖；所有后续异常汇总，并且无论如何尝试释放槽。 */
async function throwStartFailure(error, cleanup, release) {
  const errors = [error]
  try {
    await cleanup()
  } catch (cleanupError) {
    errors.push(cleanupError)
  }
  try {
    await release()
  } catch (releaseError) {
    errors.push(releaseError)
  }
  if (errors.length === 1) throw error
  throw new AggregateError(errors, String((error && error.message) || error), { cause: error })
}

// ---- 全局并发闸门（N 槽信号量）与 sweep ----
// 背景：并行/反复跑 e2e 时实例数没有上限，机器会被打满（CPU 峰值根因）；进程被强杀后临时 home 也会残留。

const SLOT_DIR = join(tmpdir(), 'dsh-e2e-slots')

/** 默认槽位数：按 CPU 折算，最多 8；可用 DSH_E2E_MAX_PARALLEL 覆盖（0 = 不限制）。 */
export function defaultSlots() {
  const env = Number(process.env.DSH_E2E_MAX_PARALLEL)
  if (Number.isFinite(env) && env >= 0) return Math.floor(env)
  const n = Math.max(2, Math.min(8, Math.floor(os.cpus().length / 2)))
  return n
}

function pidAlive(pid) {
  if (!Number.isFinite(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** 本进程持有的槽 release 函数（用于稍后补登记 home）。 */
const activeReleases = new Set()

/** 调用方显式指定的 home（DSH_E2E_HOME / opts.home）：属用户资产，sweep 永不删除。 */
const userProvidedHomes = new Set()

const SLOT_ORPHAN_AGE_MS = 60000

function validOwnerPid(owner) {
  return Boolean(owner && Number.isFinite(owner.pid) && owner.pid > 0)
}

function validTokenOwner(owner) {
  return Boolean(validOwnerPid(owner) && typeof owner.token === 'string' && owner.token)
}

async function readOwner(dir) {
  return JSON.parse(await readFile(join(dir, 'owner.json'), 'utf8'))
}

/** 读取并核对目录代际；null token 拒绝任何可解析的活 PID，含无 token 旧格式。 */
async function matchesOwnerGeneration(dir, expectedToken) {
  let owner = null
  try {
    owner = await readOwner(dir)
  } catch (e) {
    // 只有 null-token stale 回收可把 ENOENT 视为已经消失；其它文件系统读错误一律 fail closed。
    if (!(e instanceof SyntaxError)) {
      return expectedToken === null && Boolean(e && e.code === 'ENOENT')
    }
    // JSON 损坏不是读失败：保留既有语义，由外层按无效 owner + 年龄处理。
  }
  if (expectedToken === null) return !(validOwnerPid(owner) && pidAlive(owner.pid))
  return validTokenOwner(owner) && owner.token === expectedToken
}

/** Windows 瞬时占用时有限重试；成功 rename 才返回 true。 */
async function renameDirectoryAside(dir, aside) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      await rename(dir, aside)
      return true
    } catch (e) {
      if (e && e.code === 'ENOENT') return false
      // Windows 下其它进程瞬时读取 owner.json 可能让 rename 返回 EPERM/EBUSY。
      if (!e || !['EPERM', 'EBUSY'].includes(e.code) || attempt === 39) throw e
      await new Promise((r) => setTimeout(r, 25))
    }
  }
  return false
}

/**
 * 槽与 registry 锁共用唯一的回收实现。先在原路径核对代际，再原子 rename 到唯一旁路；
 * 只有旁路目录会被递归删除，旧操作绝不能对换主后的原路径执行 rm。
 * expectedToken 为 null 时只用于回收仍无有效 owner 的目录；若已出现新 owner 则放弃。
 */
async function moveOwnedDirectoryAside(dir, kind, expectedToken) {
  if (!(await matchesOwnerGeneration(dir, expectedToken))) return false
  const aside = `${dir}.${kind}-${process.pid}-${randomUUID()}`
  if (!(await renameDirectoryAside(dir, aside))) return false
  await rm(aside, { recursive: true, force: true, maxRetries: 5, retryDelay: 25 })
  return true
}

/** 回收一个"看起来被占"的槽。有效活 PID 永不被年龄驱逐；缺/坏 owner 只按年龄恢复。 */
async function reclaimStaleSlot(dir) {
  let owner
  try {
    owner = await readOwner(dir)
  } catch (e) {
    if (e && e.code === 'ENOENT' && !(await stat(dir).catch(() => null))) return false
    owner = null
  }
  if (validOwnerPid(owner)) {
    if (pidAlive(owner.pid)) return false
    const token = validTokenOwner(owner) ? owner.token : null
    return moveOwnedDirectoryAside(dir, 'stale', token)
  }
  try {
    const st = await stat(dir)
    if (Date.now() - st.mtimeMs <= SLOT_ORPHAN_AGE_MS) return false
  } catch (e) {
    if (e && e.code === 'ENOENT') return false
    throw e
  }
  return moveOwnedDirectoryAside(dir, 'stale', null)
}

/** 普通槽与 unlimited 槽共用的 owner/release；唯一目录都让 liveSlotHomes 能发现活跃 home。 */
async function createOwnedSlot(dir, home) {
  const token = randomUUID()
  try {
    await writeFile(
      join(dir, 'owner.json'),
      JSON.stringify({ pid: process.pid, at: Date.now(), home, token }),
      { flag: 'wx' },
    )
  } catch (e) {
    // 创建失败也只能清理这一代；目录若已换主，moveOwnedDirectoryAside 会拒绝。
    await moveOwnedDirectoryAside(dir, 'create-failed', token)
      .then((done) => done || moveOwnedDirectoryAside(dir, 'create-failed', null))
      .catch(() => {})
    throw e
  }
  const release = async () => {
    activeReleases.delete(release)
    await moveOwnedDirectoryAside(dir, 'released', token)
  }
  // 只改本槽的 setHome，避免同进程多实例串写别人的槽。
  release.slotDir = dir
  release.setHome = async (h) => {
    const ownerFile = join(dir, 'owner.json')
    const owner = await readOwner(dir)
    if (!validTokenOwner(owner) || owner.token !== token) {
      throw new Error(`拒绝更新已换主的并发槽：${dir}`)
    }
    const tmp = join(dir, `owner-${process.pid}-${randomUUID()}.tmp`)
    try {
      await writeFile(tmp, JSON.stringify({ ...owner, home: h }), { flag: 'wx' })
      const current = await readOwner(dir)
      if (!validTokenOwner(current) || current.token !== token) {
        throw new Error(`拒绝更新已换主的并发槽：${dir}`)
      }
      await rename(tmp, ownerFile)
    } catch (e) {
      await rm(tmp, { force: true }).catch(() => {})
      throw e
    }
  }
  activeReleases.add(release)
  return release
}

/**
 * 抢一个槽（跨 worktree/跨项目全局有效）。返回 release()。超时报错。
 * `home` 会记进 owner.json，供跨进程 sweep 识别"这个槽正在用哪个 home"，避免误删在跑的实例。
 * slots<=0 不占 N 槽，但创建独立 unlimited owner，活跃 home 保护不能随并发限制一起关闭。
 */
export async function acquireSlot({
  slots = defaultSlots(),
  timeoutMs = 600000,
  pollMs = 200,
  home = null,
} = {}) {
  await mkdir(SLOT_DIR, { recursive: true })
  if (!slots || slots <= 0) {
    const dir = await mkdtemp(join(SLOT_DIR, 'slot-unlimited-'))
    return createOwnedSlot(dir, home)
  }
  const deadline = Date.now() + timeoutMs
  for (;;) {
    for (let i = 0; i < slots; i += 1) {
      const dir = join(SLOT_DIR, 'slot-' + i)
      try {
        await mkdir(dir) // 原子：抢到即独占
      } catch (e) {
        if (!e || e.code !== 'EEXIST') throw e
        await reclaimStaleSlot(dir) // 已被占：只回收确认死 PID 或超龄无/坏 owner
        continue
      }
      // owner 写入失败由 createOwnedSlot 按本代 token 清理，不能误当 EEXIST 去抢别人的槽。
      return createOwnedSlot(dir, home)
    }
    if (Date.now() > deadline)
      throw new Error(
        `等待并发槽超时(${timeoutMs}ms, slots=${slots})；可用 DSH_E2E_MAX_PARALLEL 调整`,
      )
    await new Promise((r) => setTimeout(r, pollMs))
  }
}

/** 把真实 home 登记进**这一个**槽（只改自己，避免同进程多实例串写）。 */
async function updateSlotHome(release, home) {
  if (release && typeof release.setHome === 'function') await release.setHome(home)
}

/** 读所有活槽登记的 home（跨进程）：用于 sweep 跳过正在被其它进程使用的 home。 */ async function liveSlotHomes() {
  const out = new Set()
  try {
    for (const name of await readdir(SLOT_DIR)) {
      if (!name.startsWith('slot-')) continue
      try {
        const o = JSON.parse(await readFile(join(SLOT_DIR, name, 'owner.json'), 'utf8'))
        if (o.home && pidAlive(o.pid)) out.add(o.home)
      } catch {}
    }
  } catch {}
  return out
}

async function readResetSlotState(abs, name) {
  const dir = join(abs, name)
  let owner = null
  try {
    owner = await readOwner(dir)
  } catch {}
  return { name, dir, owner, live: validOwnerPid(owner) && pidAlive(owner.pid) }
}

async function reclaimResetSlot(state) {
  if (validOwnerPid(state.owner)) {
    const token = validTokenOwner(state.owner) ? state.owner.token : null
    return moveOwnedDirectoryAside(state.dir, 'reset-stale', token)
  }
  const st = await stat(state.dir).catch((e) => {
    if (e && e.code === 'ENOENT') return null
    throw e
  })
  if (!st || Date.now() - st.mtimeMs <= SLOT_ORPHAN_AGE_MS) return false
  return moveOwnedDirectoryAside(state.dir, 'reset-stale', null)
}

/** 只重置 slot-*；绝不删除 SLOT_DIR、用户登记、registry 锁或其临时文件。 */
export async function resetSlots() {
  const abs = resolve(SLOT_DIR)
  if (normHome(dirname(abs)) !== normHome(tmpdir()) || basename(abs) !== 'dsh-e2e-slots') {
    throw new Error(`拒绝重置：非预期并发槽目录 → ${abs}`)
  }
  let names
  try {
    names = (await readdir(abs)).filter((name) => name.startsWith('slot-'))
  } catch (e) {
    if (e && e.code === 'ENOENT') {
      return { existed: false, dir: abs, scanned: 0, reclaimed: 0, retained: 0 }
    }
    throw e
  }
  const states = []
  for (const name of names) states.push(await readResetSlotState(abs, name))
  const live = states.filter((state) => state.live)
  if (live.length) {
    throw new Error(
      `拒绝重置：仍有活 PID 并发槽（${live.map((state) => `${state.name}:pid=${state.owner.pid}`).join(', ')}）`,
    )
  }

  let reclaimed = 0
  let retained = 0
  for (const state of states) {
    if (await reclaimResetSlot(state)) reclaimed += 1
    else retained += 1
  }
  return { existed: true, dir: abs, scanned: states.length, reclaimed, retained }
}

/** 我们自己的临时目录前缀（sweep 只清这些，绝不碰 DSH 自身的 dsh-acl/dsh-spill 等）。 */
export const OWN_PREFIXES = ['dsh-isolated-env-', 'dsh-e2e-stdio-']

/** 候选等于或包含受保护 home 时都不能删，否则父候选会连真实子 home 一起删掉。 */
function containsHome(homes, key) {
  for (const home of homes) {
    if (isSameOrAncestor(key, normHome(home))) return true
  }
  return false
}

/**
 * 判定一个临时目录该不该跳过；返回原因字符串，或 null 表示可删。
 * @returns {'user-home'|'in-use'|'too-new'|'git-repository'|'missing-owner-marker'|'invalid-owner-marker'|'error'|null}
 */
async function skipReason(
  dir,
  { userHomes, activeHomes, olderThanMs, allowLegacyUnowned = false },
) {
  // 两边都归一化再比：Windows 路径大小写不敏感，登记时已归一化，这里必须同样处理。
  const key = normHome(dir)
  if (containsHome(userHomes, key)) return 'user-home'
  if (containsHome(activeHomes, key)) return 'in-use'
  let entries
  try {
    const st = await stat(dir)
    // 0 表示不做年龄筛选；文件系统 mtime 可能略晚于 Date.now()，不能因此误判 too-new。
    if (olderThanMs > 0 && Date.now() - st.mtimeMs < olderThanMs) return 'too-new'
    entries = await readdir(dir)
  } catch {
    return 'error'
  }
  if (entries.includes('.git')) return 'git-repository'
  const { state: markerState, marker } = await readHomeOwnerMarker(dir)
  if (markerState === 'invalid') return 'invalid-owner-marker'
  if (markerState === 'missing' && !allowLegacyUnowned) return 'missing-owner-marker'
  if (markerState === 'valid' && validOwnerPid(marker) && pidAlive(marker.pid)) return 'in-use'
  return null
}

/** 用户 home 的全局登记文件：跨进程共享，保证"调用方指定的 home 永不删除"在任何进程都成立。 */
const USER_HOMES_FILE = join(SLOT_DIR, 'user-homes.json')

/** 路径归一（Windows 大小写不敏感；统一分隔符；去尾斜杠，保留盘符根），用于比较。 */
function normHome(p) {
  const abs = resolve(String(p))
  const root = parse(abs).root
  const trimmed = abs.length > root.length ? abs.replace(/[\\/]+$/, '') : abs
  return process.platform === 'win32' ? trimmed.toLowerCase() : trimmed
}

/** 判定 ancestor 是否等于或包含 target（用于拦截用户目录/盘符根等高危路径）。 */
function isSameOrAncestor(candidate, protectedPath) {
  if (!candidate || !protectedPath) return false
  if (candidate === protectedPath) return true
  const sep = process.platform === 'win32' ? '\\' : '/'
  const prefix = candidate.endsWith(sep) ? candidate : candidate + sep
  return protectedPath.startsWith(prefix)
}

/**
 * 强校验隔离 home 路径：严禁等于或包含用户主目录、APPDATA、LOCALAPPDATA、临时根目录、盘符根或当前工作目录。
 * 根因防护：PowerShell 中 `$home` 与内置只读变量 `$HOME` 冲突会静默回落到真实用户目录。
 */
export function assertSafeHome(home) {
  if (!home || typeof home !== 'string' || !home.trim()) {
    throw new Error('非法的隔离 home 路径：不能为空')
  }
  const abs = resolve(home)
  const root = parse(abs).root
  const key = normHome(abs)
  if (key === normHome(root)) {
    throw new Error(`拒绝使用盘符/文件系统根目录作为隔离 home：${abs}`)
  }
  const protectedDirs = [
    ['os.homedir()', os.homedir()],
    ['USERPROFILE', process.env.USERPROFILE],
    ['HOME', process.env.HOME],
    ['APPDATA', process.env.APPDATA],
    ['LOCALAPPDATA', process.env.LOCALAPPDATA],
    ['process.cwd()', process.cwd()],
  ]
  for (const [label, raw] of protectedDirs) {
    if (!raw) continue
    const pKey = normHome(raw)
    if (isSameOrAncestor(key, pKey)) {
      throw new Error(
        `拒绝使用高危路径作为隔离 home（命中 ${label}=${raw}）：${abs}。` +
          `提示：在 PowerShell 中严禁使用 $home 变量名（会与只读内置变量 $HOME 冲突），请改用 $e2eHome 或留空让工具自动创建并清理临时目录。`,
      )
    }
  }
  for (const rawTmp of [tmpdir(), process.env.TEMP, process.env.TMP]) {
    if (rawTmp && key === normHome(rawTmp)) {
      throw new Error(
        `拒绝直接使用系统临时根目录作为隔离 home：${abs}（请使用子目录或留空自动创建）`,
      )
    }
  }
  return abs
}

/** 只读判定：是否 dry-run（仅打印将删内容，不真删）。 */
export function isDryRunEnabled() {
  return process.env.DSH_E2E_DRY_RUN === '1'
}

/**
 * 删除前的硬位置断言：只允许删除「我们自己 mkdtemp 建在系统临时目录下、且带本库前缀」的目录。
 * 任何一条不满足立即抛错（fail-loud），绝不进入删除。
 * @returns {string} 规范化后的绝对路径
 */
export function assertDeletableHome(dir) {
  if (!dir || typeof dir !== 'string' || !dir.trim()) {
    throw new Error('拒绝删除：隔离 home 路径为空')
  }
  const abs = resolve(dir)
  const root = parse(abs).root
  if (normHome(abs) === normHome(root)) {
    throw new Error(`拒绝删除：不能是盘符/文件系统根目录 → ${abs}`)
  }
  // 若目标本身就是某个受保护目录的祖先或等于它，删了会连带毁掉用户资产 → 拒绝。
  for (const raw of [
    os.homedir(),
    process.env.USERPROFILE,
    process.env.HOME,
    process.env.APPDATA,
    process.env.LOCALAPPDATA,
    process.cwd(),
  ]) {
    if (raw && isSameOrAncestor(normHome(abs), normHome(raw))) {
      throw new Error(`拒绝删除：目标是受保护目录的祖先或本身（${raw}）→ ${abs}`)
    }
  }
  // 只允许删系统临时目录的“直接子目录”，防止路径跑偏到别处。
  if (normHome(dirname(abs)) !== normHome(tmpdir())) {
    throw new Error(`拒绝删除：目录不在系统临时根目录下（父目录=${dirname(abs)}）→ ${abs}`)
  }
  const base = basename(abs)
  if (!OWN_PREFIXES.some((p) => base.startsWith(p))) {
    throw new Error(`拒绝删除：目录名不带本库前缀（${OWN_PREFIXES.join(' / ')}）→ ${abs}`)
  }
  return abs
}

const HOME_OWNER_MARKER = '.dsh-isolated-env-owner.json'
const HOME_OWNER_FORMAT_VERSION = 1
let homeOwnerPackagePromise

/** 包元数据在同一进程只读一次；并发 createTempHome 也共享同一个 Promise。 */
function loadHomeOwnerPackage() {
  if (!homeOwnerPackagePromise) {
    homeOwnerPackagePromise = readFile(new URL('../package.json', import.meta.url), 'utf8').then(
      (raw) => JSON.parse(raw),
    )
  }
  return homeOwnerPackagePromise
}

/** 新库创建 home 时写入的所有权凭据；含创建者 PID（兼容无 pid 旧格式）与包版本。 */
async function writeHomeOwnerMarker(dir) {
  const pkg = await loadHomeOwnerPackage()
  const marker = {
    formatVersion: HOME_OWNER_FORMAT_VERSION,
    uuid: randomUUID(),
    pid: process.pid,
    createdAt: new Date().toISOString(),
    packageName: pkg.name,
    packageVersion: pkg.version,
  }
  await writeFile(join(dir, HOME_OWNER_MARKER), JSON.stringify(marker, null, 2), { flag: 'wx' })
}

function isValidHomeOwnerMarker(marker) {
  if (!marker || marker.formatVersion !== HOME_OWNER_FORMAT_VERSION) return false
  if (marker.packageName !== TMP_HOME_PACKAGE) return false
  if (typeof marker.packageVersion !== 'string' || !marker.packageVersion) return false
  const uuidOk =
    typeof marker.uuid === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(marker.uuid)
  const dateOk =
    typeof marker.createdAt === 'string' && Number.isFinite(Date.parse(marker.createdAt))
  const pidOk = marker.pid === undefined || (Number.isInteger(marker.pid) && marker.pid > 0)
  return uuidOk && dateOk && pidOk
}

/** 读取并校验 home marker；无 pid 的旧格式 marker 仍判有效，pid 非法值判 invalid。 */
async function readHomeOwnerMarker(dir) {
  let raw
  try {
    raw = await readFile(join(dir, HOME_OWNER_MARKER), 'utf8')
  } catch (e) {
    if (e && e.code === 'ENOENT') return { state: 'missing', marker: null }
    return { state: 'invalid', marker: null }
  }
  try {
    const marker = JSON.parse(raw)
    return isValidHomeOwnerMarker(marker)
      ? { state: 'valid', marker }
      : { state: 'invalid', marker: null }
  } catch {
    return { state: 'invalid', marker: null }
  }
}

/** missing 可由显式 legacy 入口处理；invalid 永远失败关闭，不能把坏 marker 当作无主旧目录。 */
async function homeOwnerMarkerState(dir) {
  return (await readHomeOwnerMarker(dir)).state
}

/**
 * 安全删除一个隔离 home：先位置断言，再列出目录与验证所有权 marker，最后才删。
 * - 默认只删有效 marker；allowLegacyUnowned:true 仅放行无 marker 的旧目录，坏 marker 仍拒绝。
 * - 断言失败：抛错（fail-loud），不删；目录含 .git 同样拒绝。
 * - dry-run（DSH_E2E_DRY_RUN=1 或 dryRun:true）：只打印将删内容，不删。
 * - 真删失败：打 [cleanup][FAILED] 大声报错并返回失败，不静默吞、不中断流程。
 * @returns {Promise<{removed:boolean, skipped?:boolean, dryRun?:boolean, entries?:string[], error?:string}>}
 */
async function assertRemovableMarker(abs, allowLegacyUnowned) {
  const markerState = await homeOwnerMarkerState(abs)
  if (markerState === 'invalid') {
    throw new Error(`拒绝删除：home 所有权 marker 损坏或不受支持 → ${abs}`)
  }
  if (markerState === 'missing' && !allowLegacyUnowned) {
    throw new Error(
      `拒绝删除：home 缺少 ${HOME_OWNER_MARKER}；旧目录只能经显式 legacy 清理 → ${abs}`,
    )
  }
}

export async function safeRemoveHome(
  dir,
  {
    reason = 'cleanup',
    dryRun,
    allowLegacyUnowned = false,
    _rmFn = rm,
    _readFileFn = readFile,
    _writeFileFn = writeFile,
    _statFn = stat,
    _delayMs,
  } = {},
) {
  const abs = assertDeletableHome(dir)
  const useDry = dryRun === undefined ? isDryRunEnabled() : Boolean(dryRun)
  let entries
  try {
    entries = await readdir(abs, { withFileTypes: true })
  } catch (e) {
    if (e && e.code === 'ENOENT')
      return { removed: false, skipped: true, reason: 'missing', entries: [] }
    throw e
  }
  const names = entries.map((d) => d.name)
  if (names.includes('.git')) {
    throw new Error(`拒绝删除：目录含 .git（疑似非临时目录）→ ${abs}`)
  }
  await assertRemovableMarker(abs, allowLegacyUnowned)
  if (useDry) {
    console.log(
      `[cleanup][dry-run] 将删除 ${abs}（${names.length} 项：${previewEntries(names)}） reason=${reason}`,
    )
    return { removed: false, dryRun: true, entries: names }
  }
  const r = await rmTreeWithRetry(abs, {
    rmFn: _rmFn,
    readFileFn: _readFileFn,
    writeFileFn: _writeFileFn,
    statFn: _statFn,
    delayMs: _delayMs,
  })
  return { ...r, entries: names }
}

/** 列出目录条目预览（最多 8 项）；空目录显示“空”。 */
function previewEntries(names) {
  if (!names.length) return '空'
  return names.slice(0, 8).join(', ') + (names.length > 8 ? ', …' : '')
}

function errMsg(err) {
  return (err && err.message) || String(err)
}

/** 根目录删除失败且目录仍在时，写回原 owner marker 并显式上报恢复失败；仅 ENOENT 视为目录已消失。 */
async function restoreOwnerMarkerIfPresent(abs, markerPath, savedMarkerRaw, writeFileFn, statFn) {
  if (savedMarkerRaw === null) return null
  try {
    await statFn(abs)
  } catch (stErr) {
    if (stErr && stErr.code === 'ENOENT') return null
    console.error(
      `[cleanup][FAILED] ${abs} 核对目录状态以恢复 ${HOME_OWNER_MARKER} 失败: ${errMsg(stErr)}`,
    )
    return stErr
  }
  try {
    await writeFileFn(markerPath, savedMarkerRaw, 'utf8')
    return null
  } catch (restoreErr) {
    console.error(`[cleanup][FAILED] ${abs} 恢复 ${HOME_OWNER_MARKER} 失败: ${errMsg(restoreErr)}`)
    return restoreErr
  }
}

async function removeNonMarkerChildren(abs, names, rmFn) {
  let hasMarker = false
  let firstChildErr = null
  for (const name of names) {
    if (name === HOME_OWNER_MARKER) {
      hasMarker = true
      continue
    }
    try {
      await rmFn(join(abs, name), { recursive: true, force: true })
    } catch (e) {
      if (!firstChildErr) firstChildErr = e
    }
  }
  if (firstChildErr) throw firstChildErr
  return hasMarker
}

/** 先删除 owner marker 外的全部子条目，最后才删 marker 与根目录；遇 EBUSY 时保留或恢复所有权凭据。 */
async function removeHomeTreeOnce(abs, rmFn, { readFileFn, writeFileFn, statFn, savedMarkerRef }) {
  let names
  try {
    names = await readdir(abs)
  } catch (e) {
    if (e && e.code === 'ENOENT') return
    throw e
  }
  const hasMarker = await removeNonMarkerChildren(abs, names, rmFn)
  const markerPath = join(abs, HOME_OWNER_MARKER)
  if (hasMarker) {
    // 备份读取失败时严禁继续删除 marker，避免后续根目录删除失败导致残留目录失主。
    if (savedMarkerRef.raw === null) {
      savedMarkerRef.raw = await readFileFn(markerPath, 'utf8')
    }
    await rmFn(markerPath, { force: true })
  }
  try {
    await rmFn(abs, { recursive: true, force: true })
  } catch (rootErr) {
    const restoreErr = await restoreOwnerMarkerIfPresent(
      abs,
      markerPath,
      savedMarkerRef.raw,
      writeFileFn,
      statFn,
    )
    if (restoreErr) {
      throw new Error(`${errMsg(rootErr)}; 恢复 ${HOME_OWNER_MARKER} 失败: ${errMsg(restoreErr)}`)
    }
    throw rootErr
  }
}

/** 带重试地递归删除；Windows 先等句柄释放。失败打 [cleanup][FAILED] 但不抛（不中断流程）。 */
async function rmTreeWithRetry(
  abs,
  { rmFn = rm, readFileFn = readFile, writeFileFn = writeFile, statFn = stat, delayMs } = {},
) {
  const winWait = delayMs ?? 500
  const retryWait = delayMs ?? 300
  if (process.platform === 'win32' && winWait > 0) await new Promise((r) => setTimeout(r, winWait))
  const savedMarkerRef = { raw: null }
  const io = { readFileFn, writeFileFn, statFn, savedMarkerRef }
  let lastErr
  for (let i = 0; i < 3; i += 1) {
    try {
      await removeHomeTreeOnce(abs, rmFn, io)
      return { removed: true }
    } catch (e) {
      lastErr = e
      if (retryWait > 0) await new Promise((r) => setTimeout(r, retryWait))
    }
  }
  console.error(
    `[cleanup][FAILED] ${abs} 删除失败（已重试 3 次，保留现场未中断）: ${errMsg(lastErr)}`,
  )
  return { removed: false, error: errMsg(lastErr) }
}

/** 临时 home 命名格式：`<包名前缀>-tmptest-<kind>-<随机后缀>`（kind 如 web / stdio）。 */
export const TMP_HOME_PACKAGE = 'dsh-isolated-env'

/**
 * 创建隔离临时 home：名字形如 `dsh-isolated-env-tmptest-<kind>-XXXX`，
 * 创建后立即用 assertDeletableHome 校验，保证“能建的一定能安全删”。
 * @param {string} kind 简短英文标识（web / stdio …）
 * @returns {Promise<string>} 新建目录的绝对路径
 */
export async function createTempHome(kind) {
  const tag = String(kind || '').trim()
  if (!/^[a-z][a-z0-9]*$/.test(tag)) {
    throw new Error(`拒绝创建临时 home：kind 必须是简短英文标识（如 web / stdio）→ ${kind}`)
  }
  const prefix = `${TMP_HOME_PACKAGE}-tmptest-${tag}-`
  if (!OWN_PREFIXES.some((p) => prefix.startsWith(p))) {
    throw new Error(
      `拒绝创建临时 home：前缀不在本库前缀范围内（${OWN_PREFIXES.join(' / ')}）→ ${prefix}`,
    )
  }
  const dir = await mkdtemp(join(tmpdir(), prefix))
  try {
    assertDeletableHome(dir) // 创建即校验：位置/名字必须满足可删条件
    await writeHomeOwnerMarker(dir)
    return dir
  } catch (e) {
    // 目录刚由本函数独占创建；marker 写失败时仍须回滚，不把半成品留给默认 sweep。
    await rmTreeWithRetry(dir)
    throw e
  }
}

/**
 * 删除 profile 内的一个链接/旧空占位目录。只允许 unlink 已确认的 symlink/junction；
 * 普通文件和非空真实目录拒绝，旧空目录只 rmdir，绝不 recursive。
 * 第二参可传已校验的 profile/home 根；目标必须严格位于其内。缺省仍限系统 tmpdir。
 */
export async function removeTempLink(linkPath, allowedRoot = tmpdir()) {
  if (!linkPath) return
  const abs = resolve(String(linkPath))
  const root = resolve(String(allowedRoot))
  if (normHome(abs) === normHome(root)) {
    throw new Error(`拒绝删除链接：目标不能是允许的根目录本身 → ${abs}`)
  }
  if (!isSameOrAncestor(normHome(root), normHome(abs))) {
    throw new Error(`拒绝删除链接：不在允许的 profile/home 根内（${root}）→ ${abs}`)
  }
  let info
  try {
    info = await lstat(abs)
  } catch (e) {
    if (e && e.code === 'ENOENT') return
    throw e
  }

  // 只解析父目录，不解析目标 symlink 本身；同时拦住经由 symlink 祖先逃出根的路径。
  const [realRoot, realParent] = await Promise.all([realpath(root), realpath(dirname(abs))])
  if (!isSameOrAncestor(normHome(realRoot), normHome(realParent))) {
    throw new Error(`拒绝删除链接：真实父目录越过允许的根（${realRoot}）→ ${realParent}`)
  }
  if (info.isSymbolicLink()) {
    await unlink(abs)
    return
  }
  if (info.isDirectory()) {
    const entries = await readdir(abs)
    if (entries.length) throw new Error(`拒绝删除链接：目标是非空真实目录 → ${abs}`)
    await rmdir(abs)
    return
  }
  throw new Error(`拒绝删除链接：目标不是 symlink/junction 或旧空占位目录 → ${abs}`)
}

/** 默认登记/读取仍执行高危断言；protectOnly 仅解析 realpath/缺失尾部，不改变登记语义。 */
async function canonicalHomeKey(home, { protectOnly = false } = {}) {
  const safe = protectOnly ? resolve(home) : assertSafeHome(home)
  const missingTail = []
  let cursor = safe
  let canonical
  for (;;) {
    try {
      canonical = await realpath(cursor)
      break
    } catch (e) {
      if (!e || e.code !== 'ENOENT') throw e
      const parent = dirname(cursor)
      if (parent === cursor) throw e
      // 完整路径不存在时逐级向上找最近存在祖先；尾部可有多级，不能回退成词法 junction 别名。
      missingTail.push(basename(cursor))
      cursor = parent
    }
  }
  for (const part of missingTail.reverse()) canonical = join(canonical, part)
  if (!protectOnly) assertSafeHome(canonical)
  return normHome(canonical)
}

/** 读取全局登记的用户 home 集合（跨进程）。损坏文件必须让 sweep 失败，而不是当成空登记表继续删。 */
async function readUserHomes() {
  const out = new Set()
  try {
    const arr = JSON.parse(await readFile(USER_HOMES_FILE, 'utf8'))
    if (!Array.isArray(arr)) throw new Error('user-homes.json 的内容不是数组')
    for (const h of arr) out.add(await canonicalHomeKey(h))
  } catch (e) {
    if (e && e.code === 'ENOENT') return out
    throw new Error(`读取用户 home 登记失败：${USER_HOMES_FILE}`, { cause: e })
  }
  return out
}

const REGISTRY_LOCK_DIR = USER_HOMES_FILE + '.lock'
const REGISTRY_LOCK_TIMEOUT_MS = 10000
const REGISTRY_LOCK_STALE_MS = 30000
let userHomeWriteQueue = Promise.resolve()

/** 有效活 PID 永不因年龄被抢；死 PID 立即回收，缺/坏 owner 只按目录年龄恢复。 */
async function reclaimStaleRegistryLock() {
  let owner = null
  try {
    owner = await readOwner(REGISTRY_LOCK_DIR)
  } catch {}
  if (validOwnerPid(owner)) {
    if (pidAlive(owner.pid)) return
    const token = validTokenOwner(owner) ? owner.token : null
    await moveOwnedDirectoryAside(REGISTRY_LOCK_DIR, 'stale', token)
    return
  }
  try {
    const st = await stat(REGISTRY_LOCK_DIR)
    if (Date.now() - st.mtimeMs <= REGISTRY_LOCK_STALE_MS) return
  } catch (e) {
    if (e && e.code === 'ENOENT') return
    throw e
  }
  await moveOwnedDirectoryAside(REGISTRY_LOCK_DIR, 'stale', null)
}

/** 跨进程原子锁：mkdir 抢锁，owner 记录 pid/token，超时抛错，释放时只动自己的锁。 */
async function acquireRegistryLock() {
  await mkdir(SLOT_DIR, { recursive: true })
  const deadline = Date.now() + REGISTRY_LOCK_TIMEOUT_MS
  for (;;) {
    const token = `${process.pid}-${randomUUID()}`
    try {
      await mkdir(REGISTRY_LOCK_DIR)
    } catch (e) {
      if (!e || e.code !== 'EEXIST') throw e
      await reclaimStaleRegistryLock()
      if (Date.now() >= deadline) {
        throw new Error(`等待用户 home 登记锁超时(${REGISTRY_LOCK_TIMEOUT_MS}ms)`)
      }
      await new Promise((r) => setTimeout(r, 25))
      continue
    }
    try {
      await writeFile(
        join(REGISTRY_LOCK_DIR, 'owner.json'),
        JSON.stringify({ pid: process.pid, at: Date.now(), token }),
        { flag: 'wx' },
      )
    } catch (e) {
      await moveOwnedDirectoryAside(REGISTRY_LOCK_DIR, 'create-failed', token)
        .then((done) => done || moveOwnedDirectoryAside(REGISTRY_LOCK_DIR, 'create-failed', null))
        .catch(() => {})
      throw e
    }
    return async () => {
      await moveOwnedDirectoryAside(REGISTRY_LOCK_DIR, 'released', token)
    }
  }
}

/** 持锁后重读再写；每次写入使用唯一 tmp，失败向调用方抛出并清理自己的 tmp。 */
async function persistUserHome(key) {
  const releaseLock = await acquireRegistryLock()
  const tmp = `${USER_HOMES_FILE}.${process.pid}.${randomUUID()}.tmp`
  try {
    const existing = await readUserHomes()
    if (existing.has(key)) return
    existing.add(key)
    await writeFile(tmp, JSON.stringify([...existing], null, 2))
    await rename(tmp, USER_HOMES_FILE)
  } catch (e) {
    await rm(tmp, { force: true }).catch(() => {})
    throw e
  } finally {
    await releaseLock()
  }
}

/**
 * 把一个 home 永久登记为"用户资产"（跨进程生效）。
 * 已存在路径先 realpath，确保 junction/符号链接别名登记并保护真实目标；不存在路径仍按绝对路径登记。
 * 同进程写操作串行，跨进程通过原子锁串行；任何持久化失败都会抛给调用方。
 */
export async function registerUserHome(home) {
  if (!home) return
  const key = await canonicalHomeKey(home)
  userProvidedHomes.add(key)
  const writing = userHomeWriteQueue.then(() => persistUserHome(key))
  // 队列本身吸收前一次失败，后续登记仍可继续；本次调用仍收到原始 rejection。
  userHomeWriteQueue = writing.catch(() => {})
  return writing
}

/** 汇总本进程、跨进程登记与当前环境变量指向的用户资产。 */
async function collectSweepUserHomes() {
  const userHomes = new Set(userProvidedHomes)
  for (const h of await readUserHomes()) userHomes.add(h)
  for (const v of [process.env.DSH_E2E_HOME, process.env.DSH_HOME]) {
    if (!v) continue
    userHomes.add(normHome(v))
    // 高危路径仍跳过登记；其它登记/写盘故障必须中止 sweep，不能假装保护已持久化。
    try {
      await registerUserHome(v)
    } catch (e) {
      if (!String(e && e.message).includes('拒绝使用')) throw e
    }
  }
  return userHomes
}

/** 处理一个候选并直接累加结果，保持 dryRun/removed/freedBytes 的真实语义。 */
async function processSweepCandidate(
  dir,
  name,
  result,
  { userHomes, activeHomes, olderThanMs, allowLegacyUnowned },
) {
  const reason = await skipReason(dir, {
    userHomes,
    activeHomes,
    olderThanMs,
    allowLegacyUnowned,
  })
  if (reason) {
    result.skipped.push(name)
    result.skippedReasons[name] = reason
    return
  }
  if (result.dryRun) {
    const planned = await safeRemoveHome(dir, {
      reason: 'sweep',
      dryRun: true,
      allowLegacyUnowned,
    })
    if (!planned.skipped) result.wouldRemove.push(name)
    return
  }
  const size = await dirSize(dir)
  if (!(await removeSweepTarget(dir, allowLegacyUnowned))) {
    result.skipped.push(name)
    result.skippedReasons[name] = 'rm-failed'
    return
  }
  result.removed.push(name)
  result.freedBytes += size
}

/**
 * 清理残留临时 home：按前缀 + 年龄，跳过正在使用的。
 * 注意：调用方显式指定的 home（如 DSH_E2E_HOME）也可能落在这些前缀下——它不是"残留"，
 * 属用户资产，一律跳过（原因记为 'user-home'），绝不删。该判定**跨进程**有效：
 * 登记在 %TEMP%/dsh-e2e-slots/user-homes.json，任何进程的 sweep 都会读到。
 * dry-run 时 removed/freedBytes 只描述真实结果，计划删除的名单放在 wouldRemove。
 * protectedHomes 仅保护本次 sweep，经 realpath/缺失尾部解析后加入本地跳过集合，不写全局登记。
 * @returns {{removed:string[], wouldRemove:string[], skipped:string[], skippedReasons:Object, freedBytes:number, dryRun:boolean}}
 */
export async function sweep({
  prefixes = OWN_PREFIXES,
  olderThanMs = 0,
  dryRun = false,
  allowLegacyUnowned = false,
  protectedHomes = [],
} = {}) {
  const result = {
    removed: [],
    wouldRemove: [],
    skipped: [],
    skippedReasons: {},
    freedBytes: 0,
    dryRun: Boolean(dryRun) || isDryRunEnabled(),
  }
  const activeHomes = new Set([...activeChildren.values()].map((m) => m.home))
  for (const h of await liveSlotHomes()) activeHomes.add(h)
  const userHomes = await collectSweepUserHomes()
  for (const home of protectedHomes) {
    userHomes.add(await canonicalHomeKey(home, { protectOnly: true }))
  }
  const base = tmpdir()
  let names
  try {
    names = await readdir(base)
  } catch {
    return result
  }
  for (const name of names) {
    if (!prefixes.some((p) => name.startsWith(p))) continue
    await processSweepCandidate(join(base, name), name, result, {
      userHomes,
      activeHomes,
      olderThanMs,
      allowLegacyUnowned,
    })
  }
  return result
}

/** sweep 里真删一个候选目录；只有真实 removed 才算处理成功。 */
async function removeSweepTarget(dir, allowLegacyUnowned) {
  const r = await safeRemoveHome(dir, { reason: 'sweep', allowLegacyUnowned })
  return r.removed
}

async function dirSize(dir) {
  let total = 0
  try {
    for (const e of await readdir(dir, { withFileTypes: true })) {
      const p = join(dir, e.name)
      if (e.isDirectory()) total += await dirSize(p)
      else {
        try {
          total += (await stat(p)).size
        } catch {}
      }
    }
  } catch {}
  return total
}

/** 给隔离 home seed 一个默认工作区 —— fresh home 无工作区会导致输入框禁用("Choose a workspace to start")。 */
export async function seedWorkspace(home) {
  const dir = join(home, 'storages')
  await mkdir(dir, { recursive: true })
  const file = join(dir, 'workspace.json')
  if (await readFile(file, 'utf8').catch(() => null)) return
  const wsPath = join(home, 'work')
  await mkdir(wsPath, { recursive: true })
  const id = randomUUID()
  const now = new Date().toISOString()
  const data = {
    unit: { name: 'workspace', version: 2 },
    global: {
      initialized: true,
      workspaceIds: [id],
      archivedSessionIds: [],
      pinnedSessionIds: [],
      defaultWorkspaceId: id,
    },
    tables: {
      workspaces: {
        [id]: {
          path: wsPath,
          title: 'e2e-workspace',
          sessionIds: [],
          createdAt: now,
          updatedAt: now,
        },
      },
    },
  }
  await writeFile(file, JSON.stringify(data, null, 2))
}

/** 生成 mock provider 的 cordis patch（baseURL 可指向自带 mock server 或占位）。 */
export function mockPatch(baseURL) {
  return `# devbox 专用：给隔离实例一个 mock 模型（baseURL 指向自带 mock server 或占位）。
- id: llm-pi-ai
  name: '@deepseek-ai/dsh-llm-pi-ai'
  config:
    providers:
      mock:
        displayName: Mock
        apiKeyEnv: MOCK_KEY
        api: openai-completions
        baseURL: ${baseURL}
        models:
          - id: mock/echo
            name: Mock Echo
            contextWindow: 128000
            maxTokens: 4096
            input: [text]
- id: agent-default-model
  config:
    provider: mock
    model: mock/echo
`
}

async function linkPlugin(profDir, pluginDir) {
  const pkg = JSON.parse(await readFile(join(pluginDir, 'package.json'), 'utf8'))
  const name = pkg.name
  const real = realpathSync(pluginDir)
  const linkPath = join(profDir, 'node_modules', ...name.split('/'))
  await mkdir(dirname(linkPath), { recursive: true })
  await removeTempLink(linkPath, profDir)
  const { symlinkSync } = await import('node:fs')
  symlinkSync(real, linkPath, process.platform === 'win32' ? 'junction' : 'dir')

  const pjPath = join(profDir, 'package.json')
  const pj = JSON.parse(await readFile(pjPath, 'utf8'))
  pj.dependencies = pj.dependencies || {}
  pj.dependencies[name] = 'link:' + real.split('\\').join('/')
  pj.dsh = pj.dsh || { profile: { bundles: [] } }
  pj.dsh.profile = pj.dsh.profile || { bundles: [] }
  const bundles = (pj.dsh.profile.bundles = pj.dsh.profile.bundles || [])
  if (!bundles.includes(name)) bundles.push(name)
  await writeFile(pjPath, JSON.stringify(pj, null, 2))
  return name
}

/** 只清理本函数自建的临时 home；调用方传入的 home 永不删除（避免误删真实/预热 home）。 */
export function shouldRemoveHome({ ownHome, keepHome } = {}) {
  return Boolean(ownHome) && !keepHome
}

/**
 * @param {{plugin:string, home?:string, profileName?:string, port?:number, timeoutMs?:number, extraPatch?:string, dshCli?:string, keepHome?:boolean}} opts
 * @returns {Promise<{url:string, dshHome:string, port:number, stop:()=>Promise<void>, log:()=>string}>}
 */
export async function startInstance(opts) {
  // 禁用端口必须先于 home 登记、slot、目录与进程等一切副作用失败。
  assertFetchAllowedPort(opts.port)
  const pluginDir = opts.plugin
  const dshCli = opts.dshCli || DEFAULT_DSH_CLI
  const profileName = opts.profileName || 'e2e'
  const ownHome = !opts.home
  // 入口硬防呆：任何显式传入的 home 必须先过安全校验，绝不写入 user-homes.json 或继续启动。
  if (opts.home) {
    assertSafeHome(opts.home)
    await registerUserHome(opts.home)
  }
  // 先抢槽再建 home：抢槽超时（可能等 600s）时不会留下一个没人管的空 home。
  // 自建 home 的路径在抢到槽后才生成，因此 owner.json 里的 home 一定是真实在用的目录。
  const releaseSlot = await acquireSlot({
    slots: opts.maxParallel,
    timeoutMs: opts.slotTimeoutMs,
    home: opts.home || null,
  })
  let slotReleased = false
  const release = async () => {
    if (slotReleased) return
    slotReleased = true
    await releaseSlot()
  }
  let dshHome
  try {
    dshHome = opts.home || (await createTempHome('web'))
    // 把真实 home 补登记进本槽，供跨进程 sweep 识别"正在使用"。
    await updateSlotHome(releaseSlot, dshHome)
  } catch (e) {
    await release()
    throw e
  }
  const cleanupHome = async () => {
    // keepHome 保留的自建 home 也是"用户要留的东西"：登记为用户资产，
    // 否则下一次 sweep（本进程或别的进程）会把它当残留删掉。
    if (opts.keepHome) await registerUserHome(dshHome)
    if (shouldRemoveHome({ ownHome, keepHome: opts.keepHome }))
      await safeRemoveHome(dshHome, { reason: 'instance-cleanup' })
  }

  // 准备阶段（建目录/seed/profile/link/patch/端口）：任何一步失败都必须释放槽并清理自建 home，
  // 否则活 pid 占着槽不会自愈，同进程后续 startInstance 会一路卡到超时。
  let port
  try {
    await mkdir(dshHome, { recursive: true })
    await seedWorkspace(dshHome)
    const env = baseEnv(dshHome)
    const profDir = join(dshHome, 'profiles', profileName)

    // 1) 从 shipped `web` 模板生成干净自定义 profile（离线，不启动服务器）。
    //    若 home 已被预热（profile 已存在），跳过创建——全新 home 的首次引导可能触发依赖安装而很慢。
    const profPkg = await readFile(join(profDir, 'package.json'), 'utf8').catch(() => null)
    if (profPkg === null) {
      const made = await run(
        dshCli,
        ['--profile', profileName, '--from-default-profile', 'web', '--dump-config'],
        { env, cwd: dshHome },
      )
      if (made.code !== 0) {
        // 最常见的失败原因是根本没装 DSH / DSH_CLI 指错。给出可行动提示，而不是只丢 dsh 的原始报错。
        const raw = String(made.out || '').trim()
        const hint =
          `\n可能原因：① 未安装 DSH 运行时；② DSH_CLI 未设置或指向了不存在的路径。\n` +
          `当前使用的 dsh CLI: ${dshCli}\n` +
          `请安装 DSH 后设置环境变量 DSH_CLI 指向它（Windows 桌面版通常在 ...\\resources\\runtime\\cli\\bin\\dsh.cmd）。`
        throw new Error(`创建 profile 失败(code=${made.code}):\n${raw.slice(-2000)}${hint}`)
      }
    }

    // 2) 接线目标插件（读取其 package.json 名称）。
    await linkPlugin(profDir, pluginDir)

    // 3) 注入 mock provider patch（baseURL 可指向自带 mock server；+ 可选额外 patch）。
    const patch =
      mockPatch(opts.mockBaseURL ?? 'http://127.0.0.1:9/v1') +
      (opts.extraPatch ? '\n' + opts.extraPatch + '\n' : '')
    await writeFile(join(profDir, 'cordis.patch.yml'), patch)

    // 4) 预留端口（失败也要释放槽）。
    port = opts.port || (await freePort())
  } catch (e) {
    await throwStartFailure(e, cleanupHome, release)
  }

  const env = baseEnv(dshHome)
  const child = spawnCmd(dshCli, ['--profile', profileName, '--no-open', '--port', String(port)], {
    env,
    cwd: dshHome,
    detached: process.platform !== 'win32',
  })
  activeChildren.set(child, { home: dshHome, own: ownHome, keepHome: Boolean(opts.keepHome) })
  let log = ''
  let url
  try {
    url = await new Promise((resolve, reject) => {
      let done = false
      const timer = setTimeout(() => {
        done = true
        reject(new Error(`dsh web 未就绪(${opts.timeoutMs || 90000}ms):\n${log.slice(-3000)}`))
      }, opts.timeoutMs || 90000)
      const on = (d) => {
        log += String(d)
        const m = /dsh web:\s*(http:\/\/\S+)/.exec(log)
        if (!done && m) {
          done = true
          clearTimeout(timer)
          resolve(m[1])
        }
      }
      child.stdout?.on('data', on)
      child.stderr?.on('data', on)
      child.once('error', (e) => {
        if (!done) {
          done = true
          clearTimeout(timer)
          reject(e)
        }
      })
      child.once('exit', (code) => {
        if (!done) {
          done = true
          clearTimeout(timer)
          reject(new Error(`dsh web 提前退出(${code}):\n${log.slice(-3000)}`))
        }
      })
    })
  } catch (e) {
    // 启动失败（超时/error/早退）必须回收已起来的子进程与自建 home，否则漏孤儿实例（CPU 泄漏根因）。
    activeChildren.delete(child)
    await killChild(child)
    await throwStartFailure(
      e,
      () => cleanupAfterChild(child, dshHome, ownHome, opts.keepHome),
      release,
    )
  }

  const stop = async () => {
    activeChildren.delete(child)
    await killChild(child)
    let cleanup
    try {
      cleanup = await cleanupAfterChild(child, dshHome, ownHome, opts.keepHome)
    } finally {
      await release()
    }
    return cleanup
  }

  return { url, dshHome, port, stop, log: () => log }
}
