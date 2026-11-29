// 行为通道（stdio）：用 shipped `sdk` profile 的 stdio JSON-RPC 驱动真实 harness；
// 模型指向自带 mock server；证据从 **JSON-RPC 事件流** 取（会话日志是 zstd 压缩的，不直接读）。
import { spawn } from 'node:child_process'
import { mkdir, writeFile, readFile, readdir } from 'node:fs/promises'
import { realpathSync, symlinkSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { startMockServer } from 'dsh-llm-mock'
import { decodeZstdFrames } from 'dsh-session-assert'
import { createAbortState, createCleanupBook, raceWithAbort, throwIfAborted } from './lifecycle.mjs'
import {
  DEFAULT_DSH_CLI,
  assertSafeHome,
  shouldRemoveHome,
  safeRemoveHome,
  createTempHome,
  removeTempLink,
  mockPatch,
  killChild,
  acquireSlot,
  registerUserHome,
} from 'dsh-isolated-env'

const q = (s) => (/\s/.test(s) ? `"${s}"` : s)
const cl = (c, a) => [q(c), ...a.map(q)].join(' ')
const spawnCmd = (c, a, o) =>
  process.platform === 'win32' ? spawn(cl(c, a), { ...o, shell: true }) : spawn(c, a, o)
const run = (c, a, o) => {
  let child
  const running = new Promise((res, rej) => {
    child = spawnCmd(c, a, o)
    let out = ''
    child.stdout?.on('data', (d) => (out += d))
    child.stderr?.on('data', (d) => (out += d))
    child.once('error', rej)
    child.once('exit', (code) => res({ code, out }))
  })
  running.child = child
  return running
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** 官方 projectKey/encodeSegment 的逐字符复刻（会话目录编码）。 */
const SAFE = /^[A-Za-z0-9._-]$/
function encodeSegment(raw) {
  let o = ''
  for (const ch of String(raw))
    o +=
      ch !== '~' && SAFE.test(ch)
        ? ch
        : '~' + ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')
  return o
}
function projectKey(cwd) {
  let r = ''
  let sep = false
  for (const ch of String(cwd)) {
    if ('/\\:'.includes(ch)) {
      if (!sep) r += '-'
      sep = true
    } else if (ch !== '~' && SAFE.test(ch)) {
      r += ch
      sep = false
    } else {
      r += '~' + ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')
      sep = false
    }
  }
  return `--${(r.replace(/^-+/, '') || 'root').slice(0, 251)}--`
}

/** 会话日志是多帧 zstd 串联；用 dsh-session-assert 的按帧结构解码（按魔数切会因负载内嵌魔数截断）。 */

/** 读盘会话日志（自动解压 .zstd），返回合并文本。 */
async function readSessionLog(home, cwd, sessionId) {
  const dir = join(home, 'sessions', projectKey(cwd), encodeSegment(sessionId))
  const files = await readdir(dir).catch(() => [])
  let text = ''
  for (const f of files) {
    const buf = await readFile(join(dir, f)).catch(() => null)
    if (!buf) continue
    if (f.endsWith('.zstd')) {
      text += Buffer.concat(decodeZstdFrames(buf)).toString('utf8')
    } else {
      text += buf.toString('utf8')
    }
  }
  return { dir, files, text }
}

async function linkPlugin(profDir, pluginDir) {
  const pkg = JSON.parse(await readFile(join(pluginDir, 'package.json'), 'utf8'))
  const real = realpathSync(pluginDir)
  const linkPath = join(profDir, 'node_modules', ...pkg.name.split('/'))
  await mkdir(dirname(linkPath), { recursive: true })
  await removeTempLink(linkPath, profDir)
  symlinkSync(real, linkPath, process.platform === 'win32' ? 'junction' : 'dir')
  const pj = JSON.parse(await readFile(join(profDir, 'package.json'), 'utf8'))
  pj.dependencies = pj.dependencies || {}
  pj.dependencies[pkg.name] = 'link:' + real.split('\\').join('/')
  pj.dsh = pj.dsh || { profile: { bundles: [] } }
  pj.dsh.profile = pj.dsh.profile || { bundles: [] }
  pj.dsh.profile.bundles = pj.dsh.profile.bundles || []
  if (!pj.dsh.profile.bundles.includes(pkg.name)) pj.dsh.profile.bundles.push(pkg.name)
  await writeFile(join(profDir, 'package.json'), JSON.stringify(pj, null, 2))
}

/** 起一个 sdk stdio 客户端：返回 { request, notifs, close }。 */
async function startSdk({ dshCli, env, cwd }) {
  const child = spawnCmd(dshCli, ['--profile', 'e2e-sdk'], {
    env,
    cwd,
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  try {
    let stderr = ''
    const pending = new Map()
    child.stderr.on('data', (d) => (stderr += String(d)))
    child.once('error', (e) => {
      stderr += 'spawn error: ' + e.message
      // 快速失败：spawn 失败时立刻 reject 所有在途请求，不等 30s 超时。
      for (const [id, res] of pending) {
        pending.delete(id)
        res({ error: { message: 'spawn error: ' + e.message } })
      }
    })
    const notifs = []
    let nextId = 1
    const { createInterface } = await import('node:readline')
    const rl = createInterface({ input: child.stdout })
    rl.on('line', (line) => {
      let f
      try {
        f = JSON.parse(line)
      } catch {
        return
      }
      if (f.id !== undefined && f.method === undefined) {
        const s = pending.get(f.id)
        if (s) {
          pending.delete(f.id)
          s(f)
        }
        return
      }
      if (f.method === 'session.event' || f.method === 'session.status') notifs.push(f)
    })
    const request = (method, params) => {
      const id = nextId++
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
      return new Promise((res) => {
        pending.set(id, res)
        setTimeout(() => {
          if (pending.delete(id)) res({ error: { message: 'timeout ' + method } })
        }, 30000)
      })
    }
    return {
      request,
      notifs,
      stderr: () => stderr,
      close: async () => {
        await killChild(child)
        try {
          child.stdout?.destroy()
          child.stderr?.destroy()
        } catch {}
      },
    }
  } catch (e) {
    await killChild(child)
    throw e
  }
}

/**
 * 跑 stdio 行为通道。spec 通过 ctx.h.prompt(text) 发一轮，返回 {turnEnd, events, mockRequests}。
 */
export async function cleanupStdioResources(cleanup) {
  // 先停进程/消费者，再关 mock、删 home，最后释放保护 home 的槽位。
  for (const step of ['sdk.close', 'profile.close', 'mock.close', 'home.cleanup', 'slot.release']) {
    await cleanup.run(step)
  }
}

export async function runStdioLane({
  config,
  plugin,
  specPath,
  outDir,
  emit,
  expect,
  expectClose,
  cleanup = createCleanupBook(),
  abortState = createAbortState(),
  deps = {},
}) {
  const dshCli = config.dshCli || DEFAULT_DSH_CLI
  const userHome = config.home || process.env.DSH_E2E_HOME
  if (userHome) assertSafeHome(userHome)
  throwIfAborted(abortState)
  // stdio 车道也要过全局并发闸门（否则不受 CPU 峰值修复约束）。
  const slotPending = (deps.acquireSlot || acquireSlot)({
    // 0 是有意义的“不限制”，不能经 Number(...) || undefined 回落成默认容量。
    slots: config.maxParallel,
    home: userHome || null,
  })
  let slotReleased = false
  let acquiredSlot
  const releaseAcquired = async (acquired) => {
    if (!acquired || slotReleased) return
    slotReleased = true
    return acquired()
  }
  // abort 后清理不等慢槽；若底层之后真的拿到槽，这个后续回调仍负责且只负责释放一次。
  slotPending
    .then(
      (acquired) => {
        acquiredSlot = acquired
        if (abortState.signal) return releaseAcquired(acquired)
      },
      () => {},
    )
    .catch((error) => console.error('[cleanup][FAILED] stdio 延迟槽位释放失败:', error))
  cleanup.register('slot.release', async () => {
    if (abortState.signal) return releaseAcquired(acquiredSlot)
    const acquired = await slotPending.catch(() => null)
    return releaseAcquired(acquired)
  })
  try {
    const releaseSlot = await raceWithAbort(slotPending, abortState)
    throwIfAborted(abortState)
    return await runStdioLaneBody({
      config,
      plugin,
      specPath,
      outDir,
      emit,
      expect,
      expectClose,
      userHome,
      dshCli,
      releaseSlot,
      cleanup,
      abortState,
      deps,
    })
  } finally {
    // 无论成功失败都走与信号相同的收尾；重复调用由 cleanup book 合并。
    await cleanupStdioResources(cleanup)
  }
}

async function ensureSdkProfile({ prof, home, dshCli, env, cleanup, abortState, deps }) {
  let profilePending
  cleanup.register('profile.close', () => {
    if (profilePending?.child) return killChild(profilePending.child)
  })
  if (await readFile(join(prof, 'package.json'), 'utf8').catch(() => null)) return
  throwIfAborted(abortState)
  profilePending = (deps.run || run)(
    dshCli,
    ['--profile', 'e2e-sdk', '--from-default-profile', 'sdk', '--dump-config'],
    { env, cwd: home },
  )
  const made = await profilePending
  throwIfAborted(abortState)
  if (made.code !== 0) throw new Error('创建 sdk profile 失败: ' + made.out.slice(-1000))
}

/** stdio 车道主体（已由 runStdioLane 抢槽并负责释放）。 */
async function runStdioLaneBody({
  config,
  plugin,
  specPath,
  emit,
  expect,
  expectClose,
  userHome,
  dshCli,
  releaseSlot,
  cleanup,
  abortState,
  deps,
}) {
  const ownHome = !userHome
  const keepHome = Boolean(config.keepHome)
  let home = userHome
  let homePending = null
  cleanup.register('home.cleanup', async () => {
    const selectedHome = home || (await homePending?.catch(() => null))
    if (!selectedHome) return
    if (!shouldRemoveHome({ ownHome, keepHome })) {
      return { removed: false, skipped: true, reason: keepHome ? 'keep-home' : 'user-home' }
    }
    // 安全删除结果原样进入共享账本，而不是在 finally 中丢失。
    return safeRemoveHome(selectedHome, { reason: 'stdio-cleanup' })
  })
  throwIfAborted(abortState)
  if (!home) {
    homePending = (deps.createTempHome || createTempHome)('stdio')
    home = await homePending
    throwIfAborted(abortState)
  }
  // 自建 home 一落地就绑定到本槽；在 mock/profile/spec 任一步耗时期间，其它进程的 sweep 都能识别它。
  await releaseSlot.setHome(home)
  throwIfAborted(abortState)
  assertSafeHome(home)
  await mkdir(home, { recursive: true })
  throwIfAborted(abortState)
  if (userHome || keepHome) await registerUserHome(home)
  throwIfAborted(abortState)
  const prof = join(home, 'profiles', 'e2e-sdk')
  const env = {
    ...process.env,
    DSH_HOME: home,
    DSH_AGENTS_HOME: join(home, '.agents'),
    DSH_TELEMETRY_DISABLED: '1',
    MOCK_KEY: 'dummy',
    DEEPSEEK_API_KEY: 'mock-key',
  }

  let mock
  let sdk
  let mockPending
  let sdkPending
  cleanup.register('mock.close', async () => {
    const current = mock || (await mockPending?.catch(() => null))
    return current?.close()
  })
  cleanup.register('sdk.close', async () => {
    const current = sdk || (await sdkPending?.catch(() => null))
    return current?.close()
  })
  throwIfAborted(abortState)
  mockPending = (deps.startMockServer || startMockServer)({
    port: 0,
    sequence: config.mock?.sequence,
    successText: config.mock?.successText,
    toolName: config.mock?.toolName,
    toolArguments: config.mock?.toolArguments,
  })
  mock = await mockPending
  throwIfAborted(abortState)
  env.DEEPSEEK_BASE_URL = mock.url
  emit('mock', 'ok', { url: mock.url })

  await ensureSdkProfile({ prof, home, dshCli, env, cleanup, abortState, deps })
  throwIfAborted(abortState)
  await linkPlugin(prof, plugin)
  throwIfAborted(abortState)
  await writeFile(join(prof, 'cordis.patch.yml'), mockPatch(mock.url))
  throwIfAborted(abortState)

  const work = join(home, 'work')
  await mkdir(work, { recursive: true })
  throwIfAborted(abortState)
  sdkPending = (deps.startSdk || startSdk)({ dshCli, env, cwd: work })
  sdk = await sdkPending
  throwIfAborted(abortState)
  emit('sdk:start', 'ok', { profile: 'e2e-sdk' })

  let sessionSeq = 0
  const h = {
    async prompt(text, opts = {}) {
      throwIfAborted(abortState)
      const sessionId = opts.sessionId || 'sess-e2e-' + process.pid + '-' + ++sessionSeq
      const before = sdk.notifs.length
      const pr = await sdk.request('session/prompt', {
        sessionId,
        cwd: work,
        contentBlocks: [{ type: 'text', text }],
      })
      if (pr.error) throw new Error('prompt 失败: ' + JSON.stringify(pr.error))
      // 等到出现 turn/end：只看结构化事件类型、且只认本 session 的通知，避免用户文本或别的会话造成假完成。
      const typeOf = (n) =>
        n?.type ?? n?.params?.event?.type ?? n?.params?.type ?? n?.event?.type ?? null
      const sidOf = (n) => n?.params?.sessionId ?? n?.sessionId ?? n?.params?.session?.id ?? null
      const deadline = Date.now() + (opts.timeoutMs || 60000)
      let turnEnd = false
      while (Date.now() < deadline) {
        const slice = sdk.notifs.slice(before)
        if (slice.some((n) => typeOf(n) === 'turn/end' && sidOf(n) === sessionId)) {
          turnEnd = true
          break
        }
        await sleep(200)
        throwIfAborted(abortState)
      }
      return {
        sessionId,
        turnEnd,
        events: sdk.notifs.slice(before),
        mockRequests: mock.requests.length,
        messageId: pr.result?.messageId,
      }
    },
    // 读盘会话日志（解压 zstd）当证据
    readLog: (sessionId) => readSessionLog(home, work, sessionId),
  }

  await sleep(1200)
  throwIfAborted(abortState)
  const init = await sdk.request('initialize', {
    provider: 'mock',
    model: 'mock/echo',
    cwd: work,
  })
  throwIfAborted(abortState)
  if (init.error) throw new Error('initialize 失败: ' + JSON.stringify(init.error))
  emit('sdk:init', 'ok', { server: init.result?.serverInfo })
  throwIfAborted(abortState)
  const spec = (await import(pathToFileURL(specPath).href)).default
  throwIfAborted(abortState)
  emit('spec:start', 'ok', {})
  await spec({
    h,
    expect,
    expectClose,
    emit,
    instance: { home, url: '(stdio)' },
    mock,
    successText: config.mock?.successText,
  })
  emit('spec:done', 'ok', {})
}

// 本地 pathToFileURL
import { pathToFileURL } from 'node:url'
