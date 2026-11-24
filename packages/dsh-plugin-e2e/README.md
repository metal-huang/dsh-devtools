# dsh-plugin-e2e

插件无关的 DSH 插件 E2E 复用器：同一套引擎编排「隔离 dsh web 实例 + mock 模型 + Playwright 浏览器 + 感知」，各插件仓库只写 `e2e.config.mjs` + 一个 spec。

## 快速开始
```bash
npm i -D dsh-plugin-e2e
npx dsh-plugin-e2e install-browser   # 一次性：下载 chromium（本地也可 channel:'msedge' 用系统 Edge）
npx dsh-plugin-e2e init              # 生成 e2e.config.mjs + e2e/e2e.spec.mjs 骨架
npx dsh-plugin-e2e run               # 默认读 ./e2e.config.mjs
npx dsh-plugin-e2e run --keep-on-failure   # 失败保留实例并在 summary.url 打印 URL
npx dsh-plugin-e2e run --json        # 机器可读结果（连同 out/summary.json）
```

## `e2e.config.mjs`
```js
export default {
  plugin: '.',            // 目标插件目录（含 package.json 的 dsh.bundle；指向构建产物目录）
  spec: 'e2e/preview-dock.spec.mjs',
  out: '.tmp/e2e',        // 截图/trace/events 落这里（gitignore）
  // lane: 'browser',     // 'browser'(默认) | 'http' | 'stdio'
  channel: 'msedge',      // 'msedge'(系统 Edge) | 'chromium'(自带，需先 install-browser)
  // trace: 'on-failure', // 默认成功不存 trace；'always' 总是存；'off' 不存
  // failOnPageError: false, // true：出现 pageerror/console.error 判失败
  // dshCli: 'C:/path/to/dsh.cmd', // 不设则取 DSH_CLI，否则 PATH 的 dsh/dsh.cmd
}
```

## spec（最小示例）
spec 由 CLI 注入上下文，**直接 `export default async function`，无需 import**：
```js
export default async function ({ page, h, expect, expectClose }) {
  await h.enableSetting(page, 'myplugin.someFlag', '1')
  await h.mockPost(page, '**/myplugin/api', { ok: true, text: '...' })
  await h.typeDraft(page, '草稿')
  await h.clickAttr(page, 'data-myplugin-btn')
  const g = await h.rects(page, '.my-preview', '[data-composer-card]')
  expectClose(g.widthDiff, 0, 2, '预览宽度应等于输入框卡片')
  await h.shot('result')                    // h.shot(name)，截图落 out/result.png
}
```
> 也支持 `import { defineSpec } from 'dsh-plugin-e2e'` 包裹（恒等，仅为可读性）；两者等价。

### h 助手（browser 通道）
`enableSetting / mockPost / typeDraft / clickAttr / click(sel) / waitFor(sel) / smoke(attr) / rects / shot(name) / golden(name) / aria(name) / dismissOnboarding`
- `http` 通道：`h.post(path,body)` / `h.get(path)`
- `stdio` 通道：`h.prompt(text)` → `{ turnEnd, events, mockRequests }`；`h.readLog(sessionId)`

## 三种通道（`lane`）
- `browser`（默认）：Playwright 真 GUI；含 `golden` 像素金标准（**容差比对**，默认允许 0.2% 像素差 + 稳定化关动画/等字体）与 `aria` 快照断言。
- `http`：headless——自带 mock 当模型，直接打插件 host 路由断言（无浏览器、秒级）。
- `stdio`：shipped `sdk` profile + stdio JSON-RPC 驱动真实 harness，证据取事件流/读盘会话日志。
- `desktop`（实验）：Playwright `_electron` 启动打包版 DSH 桌面，需 `desktopExe` + 预装本插件的隔离 home（建议 CI 验证）。

## 感知产物（`out/`）
`events.json` / `summary.json`（含 lane、failed、url、pageErrors、consoleErrors）/ 每步 `*.png` / 失败时 `trace.zip`。

## 引擎做什么（插件无关）
`instance`（临时 `DSH_HOME`＋shipped `web` 模板 profile＋插件 junction＋mock provider＋seed 工作区＋起 `dsh web`＋抓 token）｜`browser`（Playwright 动作/金标准）｜`mock-server`（OpenAI 兼容 success/stall/tool_call）｜`stdio`（sdk JSON-RPC）｜`perception`（events/截图/trace）。

## 环境前置
- 需 DSH 运行时（`dsh` CLI）与浏览器；`DSH_CLI` 指向你的 `dsh`（Windows 桌面版通常在 `...\resources\runtime\cli\bin\dsh.cmd`）。
- Linux：装 `@deepseek-ai/dsh@<钉版本>` + chromium 系统库 + `fonts-noto-cjk`（否则中文截图豆腐块）。

## 边界
不 vendor harness、不依赖 DSH 源码树、仅 devDependency；每次 run 独立 `DSH_HOME`+随机端口，多项目/并行互不污染。mock provider 只解锁输入框，真正业务请求由 spec 的 `mockPost` 拦。
