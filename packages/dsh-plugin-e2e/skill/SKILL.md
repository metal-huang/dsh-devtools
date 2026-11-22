---
name: dsh-plugin-e2e
description: 给任意 DSH 插件加/跑浏览器 E2E（隔离实例 + mock 模型 + Playwright + 截图/trace/事件/断言）。当要给某个 DSH 插件补 E2E、验收插件 UI 的视觉/对齐/交互、或把插件接入统一 E2E 流程时使用。触发词：插件 E2E、给插件加测试、可视化验收、dsh-plugin-e2e。
---

# dsh-plugin-e2e（随包发布的接入说明书）

给**任意 DSH 插件**接入 E2E：同一套引擎，插件仓库只加 `e2e.config.mjs` + 一个 spec。

## 消费闭环（3 步接入）
1. 安装（一次性）：
   ```sh
   npm i -D dsh-plugin-e2e
   npx playwright install chromium   # 首次需要（本地也可 channel:msedge 用系统 Edge）
   ```
2. 生成骨架：
   ```sh
   npx dsh-plugin-e2e init           # 生成 e2e.config.mjs + e2e/e2e.spec.mjs
   ```
   编辑 `e2e.config.mjs` 的 `plugin`（指向本插件构建产物目录），写 `e2e/*.spec.mjs`。
3. 跑：
   ```sh
   npx dsh-plugin-e2e run            # 默认读 ./e2e.config.mjs
   npx dsh-plugin-e2e run --keep-on-failure   # 失败保留实例并打印 URL
   ```
   产物落 `out/`：`events.json` / `summary.json` / `*.png` / `trace.zip`。

## spec 契约（CLI 注入）
`export default async function ({ page, h, expect, expectClose, emit, instance }) { ... }`
- `h.enableSetting(page,key,val)`：写 localStorage 开关。
- `h.mockPost(page, pattern, body)`：拦请求返回固定 JSON（浏览器层 mock，不花模型额度）。
- `h.typeDraft(page,text)` / `h.clickAttr(page,'data-xxx')` / `h.rects(page,prevSel,cardSel)` / `h.shot(name)`。
- `expect(cond,msg)` / `expectClose(actual,expected,tol,msg)`：断言，失败→退出码 1。

## 配置字段
`plugin`(✓目标插件构建产物目录) / `spec` / `out`(默认 .tmp/e2e) / `channel`(默认 msedge；CI 可 chromium) / `home`(复用预热隔离 home；也可用环境变量 `DSH_E2E_HOME`) / `keepHome` / `dshCli`(默认自动找安装版，可用 `DSH_CLI` 覆盖) / `dismissOnboarding`。

## 引擎会做什么（插件无关）
临时 `DSH_HOME` + 从 shipped `web` 模板建 profile + 按插件 `package.json` junction 接线 + 注入 mock provider（解锁输入框）+ 起 `dsh web` + 抓 token URL + 启动浏览器；跑完清理。每次独立 home + 随机端口，不碰你的真实实例。

## 坑（省排查）
- 「预览版说明」引导弹窗会让背景 inert —— 引擎默认自动点「继续」。
- 隔离 profile 无模型 → 输入框 inert；引擎注入 mock provider 解锁（业务请求由 spec 的 `mockPost` 拦）。
- 扩展/browse 只能 observe、不能 mock 请求 → 浏览器层用 Playwright（系统 Edge 或 chromium）。
- 首次全新 home 可能较慢：用 `home`/`DSH_E2E_HOME` 复用预热好的隔离 home。
- 上下文型 UI（如某些插件只在子会话渲染）：用其客户端注入的 `style[data-plugin]` 等 DOM 证据做"已装载"smoke。
- 只作 devDependency，不进插件发布产物。

## 两种通道 + 金标准（P1）
- `lane:'browser'`（默认）：Playwright 真 GUI；用 `h.golden(name)` 做像素金标准（首次创建、之后 sha match/diff）、`h.aria(name)` 做 aria 快照比对。
- `lane:'http'`：headless 行为通道（无浏览器、秒级）——自带 mock 当模型，直接 `h.post(插件host路由, body)` 断言返回。
- `lane:'stdio'`：真行为通道——起 shipped `sdk` profile，用 stdio JSON-RPC 驱动真实 harness（`h.prompt(text)` 返回 {turnEnd,events,mockRequests}），模型走自带 mock；证据取事件流。
- 自带 mock：`npx dsh-plugin-e2e mock-server`（success/stall/tool_call 序列，OpenAI 兼容，不依赖 DSH 源码）。
- CI 模板见包仓库 `docs/test/ci/`（ubuntu web / windows _electron 占位）。
