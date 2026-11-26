// dsh-isolated-env：一行起一个隔离的 DSH 环境（开发者/测试/CI 复用）。
// 临时 DSH_HOME + 从 shipped `web` 模板建 profile + 按插件 package.json 接线(junction+bundles)
// + 注入 mock provider + seed 默认工作区 + 起 dsh web + 抓 token URL；stop() 清理。
//
// 硬约束：不 vendor harness、不依赖 DSH 源码树（只用安装版 CLI）；每次独立 DSH_HOME + 随机端口，
// 多项目/并行互不污染。
import { spawn } from 'node:child_process'
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises'
import { realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { randomUUID } from 'node:crypto'
import net from 'node:net'

/** 默认安装版 dsh CLI；可用 DSH_CLI 覆盖。不内置任何机器绝对路径。 */
export const DEFAULT_DSH_CLI = process.env.DSH_CLI || (process.platform === 'win32' ? 'dsh.cmd' : 'dsh')

/** 预留一个 loopback 端口再释放。 */
export async function freePort() {
  const srv = net.createServer()
  await new Promise((resolve, reject) => {
    srv.once('error', reject)
    srv.listen(0, '127.0.0.1', resolve)
  })
  const port = srv.address().port
  await new Promise((resolve, reject) => srv.close((e) => (e ? reject(e) : resolve())))
  return port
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

/** 当前已 spawn、尚未 stop 的子进程（用于"启动在途"时收到 SIGINT/SIGTERM 的兜底回收）。 */
const activeChildren = new Set()

/** 杀掉所有在途实例的子进程（信号处理器调用；解决"startInstance 尚未返回"窗口泄漏）。 */
export async function killActiveInstances() {
  const kids = [...activeChildren]
  activeChildren.clear()
  for (const c of kids) await killChild(c)
}

/** 销毁流、按所有权删 home（失败路径与 stop 共用，避免重复实现）。 */
async function cleanupAfterChild(child, dshHome, ownHome, keepHome) {
  try {
    child.stdout?.destroy()
    child.stderr?.destroy()
    child.unref?.()
  } catch {}
  if (shouldRemoveHome({ ownHome, keepHome })) {
    // Windows 进程退出/句柄释放有延迟，稍等再删，避免 rm 与被占用竞态。
    await new Promise((r) => setTimeout(r, process.platform === 'win32' ? 500 : 0))
    await rm(dshHome, { recursive: true, force: true }).catch(() => {})
  }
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
    global: { initialized: true, workspaceIds: [id], archivedSessionIds: [], pinnedSessionIds: [], defaultWorkspaceId: id },
    tables: { workspaces: { [id]: { path: wsPath, title: 'e2e-workspace', sessionIds: [], createdAt: now, updatedAt: now } } },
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
  try {
    await rm(linkPath, { force: true })
  } catch {}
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
  const pluginDir = opts.plugin
  const dshCli = opts.dshCli || DEFAULT_DSH_CLI
  const profileName = opts.profileName || 'e2e'
  const ownHome = !opts.home
  const dshHome = opts.home || (await mkdtemp(join(tmpdir(), 'dsh-isolated-env-')))
  await mkdir(dshHome, { recursive: true })
  await seedWorkspace(dshHome)
  const env = baseEnv(dshHome)
  const profDir = join(dshHome, 'profiles', profileName)

  // 1) 从 shipped `web` 模板生成干净自定义 profile（离线，不启动服务器）。
  //    若 home 已被预热（profile 已存在），跳过创建——全新 home 的首次引导可能触发依赖安装而很慢。
  const profPkg = await readFile(join(profDir, 'package.json'), 'utf8').catch(() => null)
  if (profPkg === null) {
    const made = await run(dshCli, ['--profile', profileName, '--from-default-profile', 'web', '--dump-config'], { env, cwd: dshHome })
    if (made.code !== 0) throw new Error(`创建 profile 失败(code=${made.code}):\n${made.out.slice(-2000)}`)
  }

  // 2) 接线目标插件（读取其 package.json 名称）。
  await linkPlugin(profDir, pluginDir)

  // 3) 注入 mock provider patch（baseURL 可指向自带 mock server；+ 可选额外 patch）。
  const patch = mockPatch(opts.mockBaseURL ?? 'http://127.0.0.1:9/v1') + (opts.extraPatch ? '\n' + opts.extraPatch + '\n' : '')
  await writeFile(join(profDir, 'cordis.patch.yml'), patch)

  // 4) 启动 dsh web（--no-open，随机端口），抓 stdout 的鉴权 URL。
  const port = opts.port || (await freePort())
  const child = spawnCmd(dshCli, ['--profile', profileName, '--no-open', '--port', String(port)], {
    env,
    cwd: dshHome,
    detached: process.platform !== 'win32',
  })
  activeChildren.add(child)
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
    await cleanupAfterChild(child, dshHome, ownHome, opts.keepHome)
    throw e
  }

  const stop = async () => {
    activeChildren.delete(child)
    await killChild(child)
    await cleanupAfterChild(child, dshHome, ownHome, opts.keepHome)
  }

  return { url, dshHome, port, stop, log: () => log }
}
