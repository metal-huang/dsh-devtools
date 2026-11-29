#!/usr/bin/env node
// dsh-plugin-e2e run —— 读 e2e.config.mjs，起隔离实例 + 浏览器，跑 spec，产出事件/截图/trace/断言结果。
import { pathToFileURL, fileURLToPath } from 'node:url'
import { resolve, dirname, isAbsolute, join } from 'node:path'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import {
  startInstance,
  killActiveInstances,
  sweep,
  assertSafeHome,
  registerUserHome,
} from 'dsh-isolated-env'
import { runStdioLane } from './stdio.mjs'
import {
  launchBrowser,
  dismissOnboarding,
  enableSetting,
  mockPost,
  typeDraft,
  clickAttr,
  click,
  waitFor,
  smoke,
  rects,
  golden,
  goldenAria,
} from './browser.mjs'
import { createPerception } from './perception.mjs'
import { startBrowserMock } from './browser-mock.mjs'
import { expect, expectClose } from './index.mjs'

const USAGE = `用法: dsh-plugin-e2e <命令> [选项]
  run --config <e2e.config.mjs> [--channel chromium|chrome|msedge] [--plugin <dir>] [--spec <file>] [--json] [--keep-home] [--keep-on-failure] [--max-parallel N] [--no-sweep]
  install-browser                 安装 Playwright chromium
  print-skill                     打印插件作者用 skill
  install-skill --dir <目标目录>   把 skill 安装到项目
  init --dir <目标目录>           生成 e2e 配置示例
  mock-server                     启动自带 OpenAI 兼容 mock server
  --help, -h                      显示本帮助`

const say = (...a) => (process.env.DSH_E2E_JSON ? console.error(...a) : console.log(...a))

function parseArgs(argv) {
  const out = { _: [] }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '-h') {
      out.help = true
      continue
    }
    if (a.startsWith('--')) {
      const key = a.slice(2)
      const next = argv[i + 1]
      if (next === undefined || next.startsWith('--')) out[key] = true
      else {
        out[key] = next
        i++
      }
    } else out._.push(a)
  }
  return out
}

/** 解析并发上限：未给 -> undefined(用默认)；给了数字(含 0=不限) -> 原样；非法 -> 报错。 */
function parseMaxParallel(args, config) {
  const raw = args['max-parallel'] ?? config.maxParallel
  if (raw === undefined || raw === true || raw === '') return undefined
  const n = Number(raw)
  if (!Number.isInteger(n) || n < 0) {
    throw new Error(`--max-parallel 需为非负整数（0 = 不限制），收到: ${raw}`)
  }
  return n
}

/** browser 与 desktop 两条 lane 共用的 spec helpers（避免重复实现）。
 *  注意：enableSetting/mockPost/typeDraft/clickAttr/rects 接收 spec 传入的 page 作为首参（既有契约，勿改）。 */
function makeHelpers(page, p, outDir) {
  return {
    enableSetting,
    mockPost,
    typeDraft,
    clickAttr,
    click: (sel, opts) => click(page, sel, opts),
    waitFor: (sel, t) => waitFor(page, sel, t),
    smoke: (attr) => smoke(page, attr),
    rects,
    shot: (name) => p.shot(page, name),
    golden: (name, opts = {}) => golden(page, name, { goldenDir: join(outDir, 'golden'), ...opts }),
    aria: (name, opts = {}) => goldenAria(page, name, { dir: join(outDir, 'aria'), ...opts }),
    dismissOnboarding: () => dismissOnboarding(page),
  }
}

function assertNoPageErrors(config, pageErrors, consoleErrors) {
  if (config.failOnPageError && (pageErrors.length > 0 || consoleErrors.length > 0)) {
    throw new Error(
      `failOnPageError：pageerror=${pageErrors.length}，console.error=${consoleErrors.length}`,
    )
  }
}

function finishSpec(p, config, pageErrors, consoleErrors) {
  p.emit('spec:done', 'ok', {})
  assertNoPageErrors(config, pageErrors, consoleErrors)
}

/**
 * 跑完自动清理残留临时 home（默认开启，可用 DSH_E2E_NO_SWEEP=1 或 --no-sweep 关掉）。
 * olderThanMs 用本次运行开始时间，只清"比本次更早"的残留：不碰自己、也不碰别的在跑实例
 * （跨进程保护另有 owner.json 的 home 登记兜底）。
 */
async function autoSweep(args, startedAt) {
  if (args['no-sweep'] || process.env.DSH_E2E_NO_SWEEP === '1') return null
  try {
    return await sweep({ olderThanMs: Math.max(0, Date.now() - startedAt) })
  } catch {
    return null
  }
}

async function finishLane(onDone) {
  if (onDone) reportSweep(await onDone())
}

function reportSweep(r) {
  if (!r) return
  if (r.wouldRemove?.length) {
    say(`[sweep][dry-run] 计划清理: ${r.wouldRemove.length} 个（未删除，实际释放 0.0MB）`)
  }
  if (r.removed.length) {
    const mb = (r.freedBytes / 1024 / 1024).toFixed(1)
    say(`[sweep] 清理残留临时 home: ${r.removed.length} 个，释放 ${mb}MB`)
  }
  if (r.skipped.length) {
    const by = Object.values(r.skippedReasons || {}).reduce(
      (a, k) => ((a[k] = (a[k] || 0) + 1), a),
      {},
    )
    const detail = Object.entries(by)
      .map(([k, v]) => `${k}=${v}`)
      .join(' ')
    say(`[sweep] 跳过: ${r.skipped.length} 个${detail ? '（' + detail + '）' : ''}`)
  }
}

async function reportKeptInstance(instance) {
  // 保留分支不调用 instance.stop()，因此必须补登记，避免后续 sweep 把保留现场当残留。
  if (instance.dshHome) await registerUserHome(instance.dshHome)
  say('\n[keep-on-failure] 实例保留：' + instance.url)
}

async function main() {
  const startedAt = Date.now()
  const args = parseArgs(process.argv.slice(2))
  const cwd = process.cwd()
  const sub = args._[0] || 'run'
  if (args.help || args.h || sub === 'help') {
    console.log(USAGE)
    return
  }
  if (args.json) process.env.DSH_E2E_JSON = '1'
  if (sub === 'print-skill') return printSkill()
  if (sub === 'install-skill') return installSkill(args, cwd)
  if (sub === 'init') return initScaffold(args, cwd)
  if (sub === 'mock-server') {
    const { startMockServer } = await import('dsh-llm-mock')
    const s = await startMockServer()
    console.log(JSON.stringify({ t: 'ready', url: s.url, port: s.port }))
    return
  }
  if (sub === 'install-browser') {
    // 用 playwright-core 自带 cli 装 chromium（`npx playwright install` 属 playwright 包，core 无该 bin）。
    const { createRequire } = await import('node:module')
    const { spawnSync } = await import('node:child_process')
    const req = createRequire(import.meta.url)
    let cli = null
    for (const p of ['playwright-core', 'playwright']) {
      try {
        cli = join(dirname(req.resolve(`${p}/package.json`), 'cli.js'))
        break
      } catch {}
    }
    if (!cli) {
      console.error('依赖里找不到 playwright(-core) 的 cli，无法安装浏览器；请先 npm install。')
      process.exit(1)
    }
    const r = spawnSync(process.execPath, [cli, 'install', 'chromium'], { stdio: 'inherit' })
    process.exit(r.status ?? 1)
  }
  if (sub !== 'run')
    throw new Error(
      `未知子命令: ${sub}（可用: run | print-skill | install-skill | init | mock-server | install-browser）`,
    )
  const configPath = resolve(cwd, args.config || 'e2e.config.mjs')
  if (!existsSync(configPath)) throw new Error('config 不存在: ' + configPath + '\n' + USAGE)
  const configDir = dirname(configPath)
  const mod = await import(pathToFileURL(configPath).href)
  const config = mod.default || mod

  const plugin = resolve(configDir, args.plugin || config.plugin || '.')
  const specPath = resolve(configDir, args.spec || config.spec || 'e2e/spec.mjs')
  const outDir = resolve(configDir, args.out || config.out || '.tmp/e2e')
  await mkdir(outDir, { recursive: true })

  const lane = config.lane || 'browser'
  // 参数校验放在进 lane 之前：非法值应作为用法错误（exit 2），而不是被当成一次 e2e 失败。
  let maxParallel
  try {
    maxParallel = parseMaxParallel(args, config)
  } catch (e) {
    console.error(String(e.message || e) + '\n' + USAGE)
    process.exit(2)
  }
  if (lane === 'http')
    return runHttpLane({
      config,
      plugin,
      specPath,
      outDir,
      onDone: () => autoSweep(args, startedAt),
    })
  if (lane === 'stdio')
    return runStdioLaneCli({
      config: { ...config, maxParallel },
      plugin,
      specPath,
      outDir,
      onDone: () => autoSweep(args, startedAt),
    })
  if (lane === 'desktop')
    return runDesktopLane({
      config,
      plugin,
      specPath,
      outDir,
      onDone: () => autoSweep(args, startedAt),
    })

  const p = createPerception(outDir)
  let instance
  let browserBox
  let browserMock
  let failed = false
  let error
  const pageErrors = []
  const consoleErrors = []
  // SIGINT/SIGTERM 也回收实例与 mock（finally 在默认信号终止时不会执行）。
  const onSignal = async (sig) => {
    try {
      // 先杀"启动在途"的子进程（instance 还没赋值时也能回收），再 stop 已就绪实例。
      await killActiveInstances()
      if (instance) await instance.stop()
      if (browserMock) await browserMock.close()
    } catch {}
    process.exit(sig === 'SIGINT' ? 130 : 143)
  }
  process.once('SIGINT', onSignal)
  process.once('SIGTERM', onSignal)

  try {
    p.emit('config', 'ok', { plugin, spec: specPath, out: outDir })
    // browser lane 默认真起自带 mock（config.mock === false 时不起），把 url 注入实例当模型。
    browserMock = await startBrowserMock(config)
    if (browserMock.mock)
      p.emit('mock', 'ok', { url: browserMock.mockBaseURL, port: browserMock.mock.port })
    instance = await startInstance({
      plugin,
      home: config.home || process.env.DSH_E2E_HOME,
      keepHome: Boolean(args['keep-home'] || config.keepHome),
      extraPatch: config.extraPatch,
      dshCli: config.dshCli,
      maxParallel,
      mockBaseURL: browserMock.mockBaseURL,
    })
    p.emit('instance', 'ok', { url: instance.url, port: instance.port })

    browserBox = await launchBrowser({
      channel: args.channel || config.channel,
      headless: config.headless,
    })
    const { context, page } = browserBox
    page.on('pageerror', (err) => pageErrors.push(String(err)))
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text())
    })
    await p.startTrace(context)

    await page.goto(instance.url, { waitUntil: 'domcontentloaded', timeout: 60000 })
    await page.waitForTimeout(config.bootWaitMs || 5000)
    if (config.dismissOnboarding !== false) await dismissOnboarding(page)
    p.emit('browser', 'ok', { url: page.url() })

    const specMod = await import(pathToFileURL(specPath).href)
    const spec = specMod.default
    const h = makeHelpers(page, p, outDir)
    p.emit('spec:start', 'ok', {})
    await spec({
      page,
      h,
      expect,
      expectClose,
      emit: p.emit,
      instance,
      mock: browserMock.mock,
    })
    finishSpec(p, config, pageErrors, consoleErrors)
  } catch (e) {
    failed = true
    error = String((e && e.stack) || e)
    p.emit('error', 'fail', { error })
    try {
      if (browserBox && browserBox.page)
        await browserBox.page.screenshot({ path: join(outDir, 'error.png') })
    } catch {}
  } finally {
    const traceMode = config.trace || 'on-failure'
    try {
      if (browserBox) {
        if (traceMode === 'always' || (failed && traceMode !== 'off')) {
          await p.stopTrace(browserBox.context) // 保存 trace.zip
        } else {
          await browserBox.context.tracing.stop().catch(() => {}) // 成功且非 always：丢弃 trace
        }
        await browserBox.browser.close()
      }
    } catch {}
    const keep = args['keep-on-failure'] || config.keepOnFailure
    try {
      if (instance && !(failed && keep)) {
        await instance.stop()
        p.emit('instance:stop', 'ok', {})
      } else if (instance) {
        await reportKeptInstance(instance)
      }
    } finally {
      // 资源顺序：先停消费者（browser 已关、instance 已停/或最终 process.exit），最后关 mock。
      // mock server.close 会等活跃连接；若先关 mock，stall 的 SSE 连接会让收尾卡到 stallMs。
      if (browserMock) await browserMock.close()
    }
    const summary = {
      lane: 'browser',
      failed,
      error,
      plugin,
      spec: specPath,
      outDir,
      url: instance?.url,
      mockUrl: browserMock?.mockBaseURL,
      trace: traceMode,
      pageErrors,
      consoleErrors,
    }
    await p.writeReport(summary)
    if (process.argv.includes('--json')) process.stdout.write(JSON.stringify(summary) + '\n')
    say('\n=== dsh-e2e ' + (failed ? 'FAIL' : 'PASS') + ' ===')
    say('artifacts: ' + outDir)
    reportSweep(await autoSweep(args, startedAt))
    process.removeListener('SIGINT', onSignal)
    process.removeListener('SIGTERM', onSignal)
    // 强制退出：避免 dsh 子进程/浏览器句柄残留把 Node 事件循环挂住。
    process.exit(failed ? 1 : 0)
  }
}

const SKILL_PATH = fileURLToPath(new URL('../skill/SKILL.md', import.meta.url))

/** 打印随包发布的 skill（接入说明书）。 */
async function printSkill() {
  process.stdout.write(await readFile(SKILL_PATH, 'utf8'))
}

/** 把 skill 复制到目标 skills 目录（默认 ./.dsh/skills/dsh-plugin-e2e），便于 agent 自动发现。 */
async function installSkill(args, cwd) {
  const dir = resolve(cwd, args.dir || args._[1] || '.dsh/skills/dsh-plugin-e2e')
  await mkdir(dir, { recursive: true })
  const dest = resolve(dir, 'SKILL.md')
  await writeFile(dest, await readFile(SKILL_PATH, 'utf8'))
  console.log('已安装 skill → ' + dest)
}

/** 在目标仓库生成 e2e.config.mjs + e2e/e2e.spec.mjs 骨架（已存在则不覆盖）。 */
async function initScaffold(args, cwd) {
  // --dir 是文档宣称的目标目录（USAGE 里写了），必须真的生效；此前完全忽略、总是写到 cwd。
  const base = resolve(cwd, args.dir || args._[1] || '.')
  await mkdir(base, { recursive: true })
  const cfgPath = resolve(base, 'e2e.config.mjs')
  const specDir = resolve(base, 'e2e')
  const specPath = resolve(specDir, 'e2e.spec.mjs')
  await mkdir(specDir, { recursive: true })
  const cfg = `// dsh-plugin-e2e 配置：plugin 指向本插件构建产物目录，spec 指向本 spec。
export default {
  plugin: '.',
  spec: 'e2e/e2e.spec.mjs',
  out: '.tmp/e2e',
  channel: 'chromium',
}
`
  const spec = `// 示例 spec：由 dsh-plugin-e2e 注入 { page, h, expect, expectClose, mock }。
// browser lane 默认真起自带 dsh-llm-mock（successText 默认“已按指令完成。”），这里给一条真实闭环示例。
export default async function ({ page, h, expect, mock }) {
  expect(mock && typeof mock.url === 'string', 'browser lane 应注入真实可用的 mock')
  await h.typeDraft(page, 'e2e 示例：你好')
  await page.keyboard.press('Enter')
  await page.getByText('已按指令完成。').first().waitFor({ state: 'visible', timeout: 30000 })
  expect(mock.requests.length >= 1, 'mock 应至少收到一次 /v1/chat/completions 请求')
  await h.shot('home')
}
`
  const created = []
  for (const [p, body] of [
    [cfgPath, cfg],
    [specPath, spec],
  ]) {
    try {
      await readFile(p)
    } catch {
      await writeFile(p, body)
      created.push(p)
    }
  }
  console.log(created.length ? '已生成: ' + created.join(', ') : 'config/spec 已存在，未覆盖')
  console.log('下一步：编辑 e2e.config.mjs 与 e2e/e2e.spec.mjs，然后 dsh-plugin-e2e run')
}

/** headless HTTP/行为通道：起自带 mock + 隔离实例（模型指向 mock），直接 POST 插件 host 路由断言。 */
async function runHttpLane({ config, plugin, specPath, outDir, onDone }) {
  const p = createPerception(outDir)
  let inst
  let mock
  let failed = false
  let error
  try {
    p.emit('lane', 'ok', { lane: 'http' })
    const { startMockServer } = await import('dsh-llm-mock')
    mock = await startMockServer({
      port: 0,
      sequence: config.mock?.sequence,
      successText: config.mock?.successText,
      toolName: config.mock?.toolName,
      toolArguments: config.mock?.toolArguments,
    })
    p.emit('mock', 'ok', { url: mock.url })
    inst = await startInstance({
      plugin,
      home: config.home || process.env.DSH_E2E_HOME,
      keepHome: Boolean(config.keepHome),
      extraPatch: config.extraPatch,
      dshCli: config.dshCli,
      mockBaseURL: mock.url,
    })
    p.emit('instance', 'ok', { url: inst.url, port: inst.port })
    const origin = new URL(inst.url).origin
    const jsonOf = async (r) => {
      let json = null
      try {
        json = await r.json()
      } catch {}
      return { status: r.status, json }
    }
    const h = {
      post: (path, body, init = {}) =>
        fetch(origin + path, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
          ...init,
        }).then(jsonOf),
      get: (path) => fetch(origin + path).then(jsonOf),
    }
    const spec = (await import(pathToFileURL(specPath).href)).default
    p.emit('spec:start', 'ok', {})
    await spec({ instance: inst, mock, h, expect, expectClose, emit: p.emit })
    p.emit('spec:done', 'ok', {})
  } catch (e) {
    failed = true
    error = String((e && e.stack) || e)
    p.emit('error', 'fail', { error })
  } finally {
    if (mock) await mock.close().catch(() => {})
    const url = inst?.url
    if (inst) await inst.stop().catch(() => {})
    const summary = { lane: 'http', failed, error, plugin, spec: specPath, outDir, url }
    await p.writeReport(summary)
    if (process.argv.includes('--json')) process.stdout.write(JSON.stringify(summary) + '\n')
    say('\n=== dsh-e2e(http) ' + (failed ? 'FAIL' : 'PASS') + ' ===')
    say('artifacts: ' + outDir)
    await finishLane(onDone)
    process.exit(failed ? 1 : 0)
  }
}

/** stdio 行为通道 CLI 包装：感知 + 报告 + 退出码。 */
async function runStdioLaneCli({ config, plugin, specPath, outDir, onDone }) {
  const p = createPerception(outDir)
  let failed = false
  let error
  try {
    p.emit('lane', 'ok', { lane: 'stdio' })
    await runStdioLane({ config, plugin, specPath, outDir, emit: p.emit, expect, expectClose })
  } catch (e) {
    failed = true
    error = String((e && e.stack) || e)
    p.emit('error', 'fail', { error })
  } finally {
    const summary = {
      lane: 'stdio',
      failed,
      error,
      plugin,
      spec: specPath,
      outDir,
      url: config.home || process.env.DSH_E2E_HOME,
    }
    await p.writeReport(summary)
    if (process.argv.includes('--json')) process.stdout.write(JSON.stringify(summary) + '\n')
    say('\n=== dsh-e2e(stdio) ' + (failed ? 'FAIL' : 'PASS') + ' ===')
    say('artifacts: ' + outDir)
    await finishLane(onDone)
    process.exit(failed ? 1 : 0)
  }
}

/** 桌面通道（Electron `_electron`，实验性）：启动打包版 DSH 桌面，跑同一 spec。
 *  前置：config.desktopExe（或 DSH_DESKTOP_EXE）+ config.home/DSH_E2E_HOME 指向已装好本插件的隔离 home。 */
async function runDesktopLane({ config, plugin, specPath, outDir, onDone }) {
  const p = createPerception(outDir)
  let app
  let failed = false
  let error
  const pageErrors = []
  const consoleErrors = []
  try {
    p.emit('lane', 'ok', { lane: 'desktop' })
    const exe = config.desktopExe || process.env.DSH_DESKTOP_EXE
    if (!exe)
      throw new Error(
        'desktop 通道需要 config.desktopExe 或环境变量 DSH_DESKTOP_EXE（打包版 DSH 可执行文件路径）',
      )
    const home = config.home || process.env.DSH_E2E_HOME
    if (!home)
      throw new Error('desktop 通道需要 config.home/DSH_E2E_HOME 指向【已装好本插件】的隔离 home')
    // desktop 不走 startInstance；显式 home 必须在启动前完成同样的安全校验与跨进程登记。
    assertSafeHome(home)
    await registerUserHome(home)
    const { _electron } = await import('playwright-core')
    app = await _electron.launch({
      executablePath: exe,
      args: [...(config.desktopArgs || []), `--user-data-dir=${join(home, 'user-data')}`],
      env: { ...process.env, DSH_HOME: home, DSH_PROFILE: config.profile || 'desktop' },
    })
    const page = await app.firstWindow()
    page.on('pageerror', (e) => pageErrors.push(String(e)))
    page.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(m.text())
    })
    await page.waitForTimeout(config.bootWaitMs || 5000)
    p.emit('browser', 'ok', { url: page.url() })
    const h = makeHelpers(page, p, outDir)
    const spec = (await import(pathToFileURL(specPath).href)).default
    p.emit('spec:start', 'ok', {})
    await spec({ page, h, expect, expectClose, emit: p.emit, instance: { url: '(desktop)', home } })
    finishSpec(p, config, pageErrors, consoleErrors)
  } catch (e) {
    failed = true
    error = String((e && e.stack) || e)
    p.emit('error', 'fail', { error })
  } finally {
    if (app) await app.close().catch(() => {})
    const summary = {
      lane: 'desktop',
      failed,
      error,
      plugin,
      spec: specPath,
      outDir,
      pageErrors,
      consoleErrors,
    }
    await p.writeReport(summary)
    if (process.argv.includes('--json')) process.stdout.write(JSON.stringify(summary) + '\n')
    say('\n=== dsh-plugin-e2e(desktop) ' + (failed ? 'FAIL' : 'PASS') + ' ===')
    say('artifacts: ' + outDir)
    await finishLane(onDone)
    process.exit(failed ? 1 : 0)
  }
}

main().catch((e) => {
  console.error(e)
  // 强制退出：只设 exitCode 时，残留子进程句柄会让事件循环不结束、进程（及管道）永久挂起。
  process.exit(1)
})
