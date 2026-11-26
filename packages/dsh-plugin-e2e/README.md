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
  // lane: 'browser',     // 'browser'(默认) | 'http' | 'stdio' | 'desktop'
  channel: 'msedge',      // 'msedge'(系统 Edge) | 'chromium'(自带，需先 install-browser)
  // trace: 'on-failure', // 默认成功不存 trace；'always' 总是存；'off' 不存
  // failOnPageError: false, // true：出现 pageerror/console.error 判失败
  // dshCli: 'C:/path/to/dsh.cmd', // 不设则取 DSH_CLI，否则 PATH 的 dsh/dsh.cmd
  // home: '/abs/path',   // ⚠️ 指定 DSH_HOME；设了就「永不删除」（见下方「临时目录与清理」）
  // maxParallel: 4,      // 并发槽容量；0 = 不限制（默认按 CPU 折算 2–8）
  // keepHome: false,     // true：连自建的临时 home 也保留（排查用）
  // keepOnFailure: false,// true：失败时保留实例，URL 打印在 summary.url
}
```

### 完整配置字段

| 字段 | 默认 | 说明 |
|---|---|---|
| `plugin` | **必填** | 目标插件目录 |
| `spec` | `e2e/spec.mjs` | spec 文件 |
| `out` | `.tmp/e2e` | 截图 / trace / events 落这里 |
| `lane` | `'browser'` | `browser` / `http` / `stdio` / `desktop` |
| `channel` | — | `msedge`（系统 Edge）/ `chromium`（需 `install-browser`） |
| `headless` | `true` | 建议显式 `true`：可见浏览器烧 CPU、抢焦点 |
| `trace` | `'on-failure'` | `always` / `off` |
| `failOnPageError` | `false` | `true` 时 pageerror / console.error 判失败 |
| `dshCli` | `DSH_CLI` 或 PATH | 指定 dsh 可执行文件 |
| `home` | 自建临时目录 | ⚠️ 指定 `DSH_HOME`，**设了就永不删除** |
| `maxParallel` | 按 CPU 折算 | 并发槽容量，`0` = 不限制 |
| `keepHome` | `false` | 保留**自建**的临时 home |
| `keepOnFailure` | `false` | 失败时保留实例 |
| `mock` | — | `{ sequence, successText, toolName, toolArguments }`（http/stdio 通道） |
| `desktopExe` | `DSH_DESKTOP_EXE` | desktop 通道的打包版可执行文件 |

## ⚠️ 临时目录与清理（会删文件，务必看）

`run` 会创建临时 DSH_HOME，**跑完自动清理残留**。规则：

| 情形 | 行为 |
|---|---|
| 不设 `home`（自建临时目录） | 跑完（成功或失败）**删除** |
| 不设 `home` 且 `keepHome: true` | 保留 |
| 失败且 `keepOnFailure: true` | 保留（便于人工接手） |
| **设了 `home`（或环境变量 `DSH_E2E_HOME`）** | **永不删除**——视为用户资产，跨进程有效 |

自动清理只针对**比本次运行更早**的残留，且只清本库前缀（`dsh-isolated-env-` / `dsh-e2e-stdio-`），不碰 DSH 自身的 `dsh-acl-*` 等目录。关闭方式：

```bash
npx dsh-plugin-e2e run --no-sweep        # 单次关闭
DSH_E2E_NO_SWEEP=1 npx dsh-plugin-e2e run  # 环境变量关闭
```

手动清理 / 查看：

```bash
npx dsh-isolated-env clean --dry-run   # 先看会删什么
npx dsh-isolated-env clean             # 真删
npx dsh-isolated-env slots             # 看并发槽占用
```

## 并发控制（为什么需要）

反复或并行跑 e2e 会把机器打满（CPU 峰值）。`run` 默认经过**全局 N 槽信号量**（`%TEMP%/dsh-e2e-slots/`，跨进程 / 跨 worktree 有效）：

```bash
npx dsh-plugin-e2e run --max-parallel 5    # 指定容量
DSH_E2E_MAX_PARALLEL=3 npx dsh-plugin-e2e run
npx dsh-plugin-e2e run --max-parallel 0    # 0 = 不限制（慎用）
```

满了会排队（默认 600s 超时）；持有者进程已死时槽自动回收，不会死锁。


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
- **Node >= 22.15.0**（stdio 通道解码会话日志用到 `node:zlib` 的 zstd API，该 API 自 v22.15 / v23.8 起提供）。
- Linux：装 `@deepseek-ai/dsh@<钉版本>` + chromium 系统库 + `fonts-noto-cjk`（否则中文截图豆腐块）。

## 边界
不 vendor harness、不依赖 DSH 源码树、仅 devDependency；每次 run 独立 `DSH_HOME`+随机端口，多项目/并行互不污染。mock provider 只解锁输入框，真正业务请求由 spec 的 `mockPost` 拦。
