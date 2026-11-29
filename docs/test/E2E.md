# DSH 插件 E2E 规范（dsh-plugin-e2e）

> 目标：**一套插件无关的 E2E 复用器**，每个 DSH 插件仓库只加 `e2e.config.mjs` + 一个 spec，就能复用同一套「隔离实例 + mock 模型 + Playwright + 感知」流程。
> 边界：不 vendor harness、不依赖 DSH 源码树、工具仅 devDependency；每次 run 独立 `DSH_HOME` + 随机端口，多项目/并行互不污染。

## 一、接入（每个插件仓库只做这 3 步）

1. 把引擎加为开发依赖（本机用 link，发布后换版本号）：
   ```json
   "devDependencies": { "dsh-plugin-e2e": "link:<你的 devtools 路径>/packages/dsh-plugin-e2e" },
   "scripts": { "e2e": "dsh-plugin-e2e run" }
   ```
2. 写 `e2e.config.mjs`（见字段表）。
3. 写 `e2e/<name>.spec.mjs`（`export default async function ({ page, h, expect, expectClose }) { ... }`，**不 import 引擎包**，由 CLI 注入上下文）。

## 二、`e2e.config.mjs` 字段

| 字段 | 必填 | 说明 |
|---|---|---|
| `plugin` | ✓ | 目标插件目录（含 `package.json` 的 `dsh.bundle`；指向其**构建产物**目录，含 `client.js`） |
| `spec` | ✓ | spec 相对路径，默认 `e2e/spec.mjs` |
| `out` |  | 产物目录，默认 `.tmp/e2e`（务必 gitignore） |
| `home` |  | 复用预热好的隔离 home（profile 已生成，启动快）；不给则每次新建临时 home（首次可能慢） |
| `keepHome` |  | 保留 home（配合 `home` 复用） |
| `channel` |  | Playwright 浏览器频道，默认 `chromium`（用 `install-browser` 装的 Playwright 自带 Chromium）；也可 `msedge` 用系统 Edge |
| `extraPatch` |  | 额外 cordis patch（追加到 mock provider patch 之后） |
| `dshCli` |  | `dsh` CLI 路径；默认取 `DSH_CLI`，否则用 PATH 里的 `dsh`/`dsh.cmd`（**不再内置任何机器绝对路径**）——建议显式设 `DSH_CLI` |
| `bootWaitMs` / `dismissOnboarding` |  | 启动后等待毫秒 / 是否自动关「预览版说明」引导弹窗（默认 true） |
| `lane` |  | `browser`(默认) / `http` / `stdio` / `desktop`(实验) |
| `trace` |  | `on-failure`(默认：成功不存、失败存) / `always` / `off` |
| `failOnPageError` |  | `true` 时，pageerror / console.error 非空判失败 |

## 三、spec 契约

CLI 注入：`{ page, h, expect, expectClose, emit, instance, mock }`
- `page`：Playwright Page（已导航到隔离实例、已关引导）。
- `mock`：`browser` 通道默认真起的 `dsh-llm-mock`（`{ url, port, requests, close }`）；`mock:false` 时为 `null`。可用 `mock.requests` 断言模型真实收到请求。
- `h.enableSetting(page, key, value)`：写 localStorage 开关。
- `h.mockPost(page, pattern, body, status?)`：拦某请求返回固定 JSON（浏览器层 mock，避免真模型）。
- `h.typeDraft(page, text)`：主输入框键入草稿。
- `h.clickAttr(page, 'data-xxx')`：点带该 data-* 属性的按钮。
- `h.click(selector)` / `h.waitFor(selector)` / `h.smoke(attr)`：通用点击 / 等可见 / `[attr]` 已装载证据（返回 bool）。
- `h.rects(page, prevSel, cardSel)`：取几何 `{leftDiff,widthDiff,gapAboveCard,...}`。
- `h.shot(name)`：截图到 `out/name.png`（注意签名是 `h.shot(name)`，不是 `h.shot(page,name)`）。
- `expect(cond,msg)` / `expectClose(actual,expected,tol,msg)`：断言，失败抛错 → CLI 记 FAIL、退出码 1。

## 四、产物（感知）
每次 run 在 `out/` 产出：
- `events.json`：结构化事件流 `{ts,phase,status,detail}`（stage/step 级）。
- `summary.json`：`{failed, plugin, spec, outDir, events}`。
- `<name>.png`：spec 里 `h.shot(name)` 的每步截图。
- `trace.zip`：Playwright trace（`npx playwright show-trace trace.zip` 回放）。

## 五、退出码与开关
`dsh-plugin-e2e run [--config e2e.config.mjs] [--plugin <dir>] [--spec <file>] [--out <dir>] [--channel msedge|chromium] [--keep-on-failure] [--keep-home] [--json]`
- 退出码：`0` PASS / `1` FAIL。
- `--keep-on-failure`：失败时**保留实例与进程**，URL 写入 `summary.json` 的 `url` 字段，供人工接手。
- `--json`：stdout **只输出**机器可读 summary（单行 JSON，可整段 `JSON.parse`；同 `out/summary.json`，含 `lane/failed/url/pageErrors/consoleErrors`）；人类日志一律走 stderr。
- `dsh-plugin-e2e install-browser`：装 chromium（内部调用 playwright-core 的 cli；无需额外 playwright 包）。

## 六、已知坑（踩过）
1. **引导弹窗**：「预览版说明」模态会让背景 `inert`，必须先点「继续」（引擎默认自动关，可用 `dismissOnboarding:false` 关掉此行为）。
2. **输入框 inert 无模型**：隔离 profile 默认无模型 → 编辑器禁用。引擎注入 **mock provider**（`llm-pi-ai` + `agent-default-model`）：`browser` 通道**默认真起自带 `dsh-llm-mock`**（`mock` 可配 sequence/successText/toolName/toolArguments）并把它注入实例，模型会真回复，spec 里可按 `mock.requests` 断言；设 `mock:false` 时才回落到死端口、仅解锁输入框，业务请求由 spec 的 `mockPost` 拦。
3. **browse/扩展只能 observe、不能 mock 请求**：所以浏览器层用 **Playwright**（默认 chromium，也可 msedge），不用扩展。
4. **PowerShell 坑**：`$home` 是只读自动变量；按命令行文本 `-match` 杀进程会把"跑命令的宿主进程"自己匹配杀掉（尤其命令文本里带 `--no-open`/插件名时）——**不要用命令行文本匹配做清理**。
5. **上下文型 UI**：某些插件（如 dsh-subagent-resume）的 UI 只在特定上下文（子代理子会话）渲染；普通会话断言不到时，用其客户端注入的 `style[data-plugin]` 等 DOM 证据做"已装载"smoke。

## 七、CI（模板）
Linux 无桌面也能跑：`dsh web` 可无头启动，`browser` 通道默认 `chromium`，模型由自带 `dsh-llm-mock` 真起（无需系统 Edge、无需真实 key），因此在**云端 Ubuntu + chromium** 上即可跑完整闭环。

- **可直接参考**：`docs/test/ci/e2e-web.yml`（ubuntu-24.04 + chromium）：`npm ci` → `npm run build` → 钉版本装 `@deepseek-ai/dsh` → `npx playwright install --with-deps chromium` → 装 `fonts-noto-cjk` → `npx dsh-plugin-e2e run --channel chromium`，产物 `.tmp/e2e` 上传 artifact。
- **不是可直接运行的模板**：`docs/test/ci/e2e-desktop.yml` 只是 Windows + `_electron` 的占位草案。desktop 驱动虽已实现，仍需自行准备打包版 `desktopExe` 和已装插件的隔离 home，并在 config 里设 `lane:'desktop'`；该文件没有补齐这些条件。

> web 步骤以 `docs/test/ci/e2e-web.yml` 为准；desktop 草案不要原样放进 CI。

## 九 · 两种通道、金标准与 CI（P1 进展）
- `lane:'browser'`（默认）：Playwright 真 GUI，模型由默认真起、可脚本化的 `dsh-llm-mock` 提供（`mock:false` 关闭）；金标准 `h.golden(name)`（像素**容差比对**：默认允许 0.2% 像素差，并稳定化=关动画/等字体，降跨机器误报）、`h.aria(name)`（aria 快照文本比对）。
- `lane:'desktop'`（实验）：用 Playwright `_electron` 启动打包版 DSH 桌面跑同一 spec（驱动已实现 `runDesktopLane`）；需 `desktopExe`（或 `DSH_DESKTOP_EXE`）+ 指向**已装好本插件的隔离 home**。本机默认不实测（避免再起一个桌面实例干扰运行中的 App），建议在 CI/独立机器验证。
- `lane:'http'`：headless 行为通道——自带 mock 当模型 + 直接 POST 插件 host 路由断言（无浏览器、秒级）。
- `lane:'stdio'`：真行为通道——启动 shipped `sdk` profile，用 **stdio JSON-RPC** 驱动真实 harness，模型走自带 mock；证据取自 JSON-RPC **事件流**（会话日志是 zstd 压缩的）。注意：依赖 `webServer` 服务的插件（如带 HTTP 路由的）在 sdk 下不激活，属预期。
- 自带 mock server：`dsh-plugin-e2e mock-server`；序列 success/stall/tool_call（`/v1/models` + `/v1/chat/completions` SSE/JSON）。
- CI 文档：`docs/test/ci/e2e-web.yml` 是可参考的 Ubuntu/Chromium 模板；`e2e-desktop.yml` 仅为桌面占位草案，缺少 desktopExe、隔离 home 等必要条件，不能原样运行。
- Linux 从 npm 起 web **实测可行且已端到端跑通**：`npm i @deepseek-ai/dsh@0.2.2-rc.5`（**必须钉版本**）→ `dsh --profile web --no-open` 无桌面可起；再装 Playwright chromium + 系统库（`libnss3 libnspr4 …`）、给隔离 home **seed 一个默认工作区**（否则输入框禁用"Choose a workspace to start"），preview-dock **browser lane 在 WSL Linux PASS**（截图/trace 产出）。⚠️ 坑：`dsh-web-app` 的 npm `latest` 指向过期坏版本 `0.0.1-rc.1`（E404）；另 WSL 默认缺中文字体（豆腐块，纯视觉，装 `fonts-noto-cjk` 即可）。
- 已完成：stdio 通道 + electron 桌面驱动（实验，需 `desktopExe`）。
- **Linux 依赖清单（Ubuntu/Debian）**：`libnss3 libnspr4 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 libxkbcommon0 libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libgbm1 libpango-1.0-0 libcairo2 libasound2`（chromium 运行库）+ **`fonts-noto-cjk`（否则中文截图豆腐块/□□□）**。`npx playwright install --with-deps chromium` 会装浏览器本体及多数系统库，但**不含 CJK 字体**，需单独 `apt-get install fonts-noto-cjk`。

## 八、无密钥 replay（后续，暂缓）官方做法：禁用真实 adapter 行 + `installLlmReplay` 在空 provider 目录回放录制的会话日志（`DSH_SNAPSHOT=record` 带 key 录一次，之后无密钥确定性回放）；另提供 `dsh-llm-mock-server`（脚本化 OpenAI 兼容）、`dsh-llm-replay` 包。
- 现阶段**未采用 replay**：用 mock provider + `mockPost` 即可跨项目验证，无需真实 key/日志。
- 若要用 replay：需解决 ① fixture 来源与授权（无日志需真实 key 录一次并脱敏）；② `installLlmReplay` 能否黑盒外置（官方车道是进程内 scaffold，未必能直接外置）。**先验证跨项目复用（已完成），再投入 replay。**
