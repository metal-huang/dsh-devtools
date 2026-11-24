// 行为通道（stdio）：用 shipped `sdk` profile 的 stdio JSON-RPC 驱动真实 harness；
// 模型指向自带 mock server；证据从 **JSON-RPC 事件流** 取（会话日志是 zstd 压缩的，不直接读）。
import { spawn } from 'node:child_process'
import { mkdtemp, mkdir, writeFile, readFile, readdir } from 'node:fs/promises'
import { realpathSync, symlinkSync, rmSync } from 'node:fs'
import { zstdDecompressSync } from 'node:zlib'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { startMockServer } from './mock-server.mjs'

const DEFAULT_DSH_CLI = process.env.DSH_CLI || (process.platform === 'win32' ? 'dsh.cmd' : 'dsh')
const q = (s) => (/\s/.test(s) ? `"${s}"` : s)
const cl = (c, a) => [q(c), ...a.map(q)].join(' ')
const spawnCmd = (c, a, o) => (process.platform === 'win32' ? spawn(cl(c, a), { ...o, shell: true }) : spawn(c, a, o))
const run = (c, a, o) =>
  new Promise((res, rej) => {
    const ch = spawnCmd(c, a, o)
    let out = ''
    ch.stdout?.on('data', (d) => (out += d))
    ch.stderr?.on('data', (d) => (out += d))
    ch.once('error', rej)
    ch.once('exit', (code) => res({ code, out }))
  })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** 官方 projectKey/encodeSegment 的逐字符复刻（会话目录编码）。 */
const SAFE = /^[A-Za-z0-9._-]$/
function encodeSegment(raw) {
  let o = ''
  for (const ch of String(raw)) o += ch !== '~' && SAFE.test(ch) ? ch : '~' + ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')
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

/** 会话日志是多帧 zstd 串联（每次 append 一帧）；Node 一次性解压只吃第一帧，故按 magic 切帧逐帧解。 */
function decodeZstdFrames(buf) {
  const M = [0x28, 0xb5, 0x2f, 0xfd]
  const idx = []
  for (let i = 0; i <= buf.length - 4; i += 1) {
    if (buf[i] === M[0] && buf[i + 1] === M[1] && buf[i + 2] === M[2] && buf[i + 3] === M[3]) idx.push(i)
  }
  if (idx.length === 0) return buf.toString('utf8')
  let t = ''
  for (let k = 0; k < idx.length; k += 1) {
    const seg = buf.subarray(idx[k], k + 1 < idx.length ? idx[k + 1] : buf.length)
    try {
      t += zstdDecompressSync(seg).toString('utf8')
    } catch {}
  }
  return t
}

/** 读盘会话日志（自动解压 .zstd），返回合并文本与断言用布尔。 */
async function readSessionLog(home, cwd, sessionId) {
  const dir = join(home, 'sessions', projectKey(cwd), encodeSegment(sessionId))
  const files = await readdir(dir).catch(() => [])
  let text = ''
  for (const f of files) {
    const buf = await readFile(join(dir, f)).catch(() => null)
    if (!buf) continue
    if (f.endsWith('.zstd')) {
      text += decodeZstdFrames(buf)
    } else {
      text += buf.toString('utf8')
    }
  }
  return {
    dir,
    files,
    hasTurnEnd: text.includes('turn/end'),
    hasAssistant: text.includes('assistant/message'),
    hasUser: text.includes('user/message'),
    text,
  }
}

async function linkPlugin(profDir, pluginDir) {
  const pkg = JSON.parse(await readFile(join(pluginDir, 'package.json'), 'utf8'))
  const real = realpathSync(pluginDir)
  const linkPath = join(profDir, 'node_modules', ...pkg.name.split('/'))
  await mkdir(dirname(linkPath), { recursive: true })
  rmSync(linkPath, { recursive: true, force: true })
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

function mockPatch(baseURL) {
  return `- id: llm-pi-ai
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

/** 起一个 sdk stdio 客户端：返回 { request, notifs, close }。 */
async function startSdk({ dshCli, env, cwd }) {
  const child = spawnCmd(dshCli, ['--profile', 'e2e-sdk'], { env, cwd, stdio: ['pipe', 'pipe', 'pipe'] })
  let stderr = ''
  child.stderr.on('data', (d) => (stderr += String(d)))
  const notifs = []
  const pending = new Map()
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
  return { request, notifs, stderr: () => stderr, close: () => { try { child.kill() } catch {} } }
}

/**
 * 跑 stdio 行为通道。spec 通过 ctx.h.prompt(text) 发一轮，返回 {turnEnd, events, mockRequests}。
 */
export async function runStdioLane({ config, plugin, specPath, outDir, emit, expect, expectClose }) {
  const dshCli = config.dshCli || DEFAULT_DSH_CLI
  const home = config.home || process.env.DSH_E2E_HOME || (await mkdtemp(join(tmpdir(), 'dsh-e2e-stdio-')))
  await mkdir(home, { recursive: true })
  const prof = join(home, 'profiles', 'e2e-sdk')
  const env = { ...process.env, DSH_HOME: home, DSH_AGENTS_HOME: join(home, '.agents'), DSH_TELEMETRY_DISABLED: '1', MOCK_KEY: 'dummy', DEEPSEEK_API_KEY: 'mock-key' }

  const mock = await startMockServer({
    port: 0,
    sequence: config.mock?.sequence,
    successText: config.mock?.successText,
    toolName: config.mock?.toolName,
    toolArguments: config.mock?.toolArguments,
  })
  env.DEEPSEEK_BASE_URL = mock.url
  emit('mock', 'ok', { url: mock.url })

  if (!(await readFile(join(prof, 'package.json'), 'utf8').catch(() => null))) {
    const made = await run(dshCli, ['--profile', 'e2e-sdk', '--from-default-profile', 'sdk', '--dump-config'], { env, cwd: home })
    if (made.code !== 0) throw new Error('创建 sdk profile 失败: ' + made.out.slice(-1000))
  }
  await linkPlugin(prof, plugin)
  await writeFile(join(prof, 'cordis.patch.yml'), mockPatch(mock.url))

  const work = join(home, 'work')
  await mkdir(work, { recursive: true })
  const sdk = await startSdk({ dshCli, env, cwd: work })
  emit('sdk:start', 'ok', { profile: 'e2e-sdk' })
  await sleep(1200)
  const init = await sdk.request('initialize', { provider: 'mock', model: 'mock/echo', cwd: work })
  if (init.error) throw new Error('initialize 失败: ' + JSON.stringify(init.error))
  emit('sdk:init', 'ok', { server: init.result?.serverInfo })

  let sessionSeq = 0
  const h = {
    async prompt(text, opts = {}) {
      const sessionId = opts.sessionId || 'sess-e2e-' + process.pid + '-' + ++sessionSeq
      const before = sdk.notifs.length
      const pr = await sdk.request('session/prompt', { sessionId, cwd: work, contentBlocks: [{ type: 'text', text }] })
      if (pr.error) throw new Error('prompt 失败: ' + JSON.stringify(pr.error))
      // 等到出现 turn/end
      const deadline = Date.now() + (opts.timeoutMs || 60000)
      let turnEnd = false
      while (Date.now() < deadline) {
        const slice = sdk.notifs.slice(before)
        if (slice.some((n) => JSON.stringify(n).includes('turn/end'))) {
          turnEnd = true
          break
        }
        await sleep(200)
      }
      return { sessionId, turnEnd, events: sdk.notifs.slice(before), mockRequests: mock.requests.length, messageId: pr.result?.messageId }
    },
    // 读盘会话日志（解压 zstd）当证据
    readLog: (sessionId) => readSessionLog(home, work, sessionId),
  }

  try {
    const spec = (await import(pathToFileURL(specPath).href)).default
    emit('spec:start', 'ok', {})
    await spec({ h, expect, expectClose, emit, instance: { home, url: '(stdio)' }, mock, successText: config.mock?.successText })
    emit('spec:done', 'ok', {})
  } finally {
    sdk.close()
    await mock.close().catch(() => {})
  }
}

// 本地 pathToFileURL
import { pathToFileURL } from 'node:url'
