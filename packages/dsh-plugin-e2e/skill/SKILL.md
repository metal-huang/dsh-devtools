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
   npx dsh-plugin-e2e install-browser   # 下载 chromium（本地也可 channel:'msedge' 用系统 Edge）
   ```
2. 生成骨架：
   ```sh
   npx dsh-plugin-e2e init             # 生成 e2e.config.mjs + e2e/e2e.spec.mjs
   ```
   编辑 `e2e.config.mjs` 的 `plugin`（指向本插件构建产物目录），写 `e2e/*.spec.mjs`。
3. 跑：
   ```sh
   npx dsh-plugin-e2e run              # 默认读 ./e2e.config.mjs
   npx dsh-plugin-e2e run --keep-on-failure   # 失败保留实例，summary.url 里有 URL
   npx dsh-plugin-e2e run --json       # 机器可读结果（含 summary.json）
   ```

## spec 契约（CLI 注入，无需 import）
```js
export default async function ({ page, h, expect, expectClose, emit, instance, mock }) {
  await h.enableSetting(page, 'myplugin.someFlag', '1')
  await h.mockPost(page, '**/myplugin/api', { ok: true, text: '...' })
  await h.typeDraft(page, '草稿')
  await h.clickAttr(page, 'data-myplugin-btn')
  const g = await h.rects(page, '.my-preview', '[data-composer-card]')
  expectClose(g.widthDiff, 0, 2, '预览宽度应等于输入框卡片')
  await h.shot('result')          // h.shot(name)
}
```
> 也支持 `import { defineSpec } from 'dsh-plugin-e2e'` 包裹（恒等）；两者等价。

## h 助手
- browser：`enableSetting / mockPost / typeDraft / clickAttr / click(sel) / waitFor(sel) / smoke(attr) / rects / shot(name) / golden(name) / aria(name) / dismissOnboarding`
- http：`h.post(path,body)` / `h.get(path)`
- stdio：`h.prompt(text)` → `{turnEnd,events,mockRequests}`；`h.readLog(sessionId)`
- 断言：`expect(cond,msg)` / `expectClose(actual,expected,tol,msg)`，失败→退出码 1。

## 配置字段
`plugin`(✓) / `spec` / `out`(默认 .tmp/e2e) / `lane`(browser|http|stdio) / `channel`(chromium 默认|msedge) / `mock`(browser 默认真起 mock，`false` 关闭) / `trace`(on-failure|always|off，默认 on-failure) / `failOnPageError`(bool) / `home`(复用预热 home，或 `DSH_E2E_HOME`) / `keepHome` / `keepOnFailure` / `dshCli`(**默认取 DSH_CLI，否则 PATH 的 dsh/dsh.cmd；Windows 桌面版示例 `C:\...\resources\runtime\cli\bin\dsh.cmd`**) / `dismissOnboarding`。

## 三种通道 + 金标准
- `lane:'browser'`（默认）：Playwright 真 GUI；**默认真起自带 `dsh-llm-mock`**（`mock` 可配 sequence/successText/toolName/toolArguments，spec 里拿 `mock.requests` 断言），`mock:false` 时回落到只解锁输入框的死端口；`h.golden(name)` 像素金标准（容差比对，默认 0.2% 差 + 稳定化）、`h.aria(name)` aria 快照。
- `lane:'http'`：headless（无浏览器、秒级）——自带 mock 当模型，`h.post` 打插件 host 路由断言。
- `lane:'stdio'`：shipped `sdk` profile + stdio JSON-RPC 驱动真 harness，证据取事件流/读盘日志。
- `lane:'desktop'`（实验）：Playwright `_electron` 启动打包版 DSH；需 `desktopExe` + 预装本插件的隔离 home。
- 自带 mock：`npx dsh-plugin-e2e mock-server`（success/stall/tool_call，OpenAI 兼容，不依赖 DSH 源码）。

## 坑（省排查）
- 「预览版说明」引导弹窗会让背景 inert —— 引擎默认自动点「继续」。
- 隔离 profile 无模型 → 输入框 inert；引擎注入 mock provider 解锁（browser 通道默认真起 dsh-llm-mock 让它真回复；`mock:false` 时仅解锁，业务请求仍由 `mockPost` 拦）。
- 扩展/browse 只能 observe、不能 mock 请求 → 用 Playwright（默认 chromium；也可用系统 chrome / msedge，GitHub CI 用预装 Chrome）。
- 首次全新 home 可能较慢：用 `home`/`DSH_E2E_HOME` 复用预热 home。
- **安全红线（PowerShell 严禁 `$home` 变量与手写 `Remove-Item`）**：在 PowerShell 中**严禁使用 `$home` 作为变量名**（`$HOME` 为只读内置自动变量，大小写不敏感，赋值失败后会回落到真实用户目录），也**严禁在外部脚本手写 `Remove-Item -Recurse -Force` 清理 `DSH_E2E_HOME`**；直接不设 `home` 即可让 `browser`/`http`/`stdio` 三通道自动创建并安全清理受 `OWN_PREFIXES` 保护的临时目录（入口已加 `assertSafeHome` 硬拦截；删目录走 `safeRemoveHome`：先断言位置 + 列目录再删，删不掉大声报错不静默；设 `DSH_E2E_DRY_RUN=1` 只打印不删）。
- **首选现成入口**：直接 `npx dsh-plugin-e2e run`（不设 `home`/`DSH_E2E_HOME`）即可，跑完自动建/清临时目录；禁止手写临时目录变量或 `Remove-Item`（仓库内可直接 `npm run e2e:smoke` 跑通整条链路）。注意：仓库内的 `e2e:smoke` 是用 scaffold 临时生成插件来验证**工具链闭环**，不是把本仓库发布包当被测插件，也不是本仓库产品功能自测。
- **临时目录与清理（会删文件）**：不设 `home` 时跑完自动删除自建临时 home；设了 `home`/`DSH_E2E_HOME` 时会校验并跨进程登记，本库 sweep 跳过；`keepHome:true` / `keepOnFailure` 保留的 home 也会登记。`run` 结束默认会自动清理**比本次更早**的残留，只清本库前缀（`dsh-isolated-env-`/`dsh-e2e-stdio-`）。关闭：`--no-sweep` 或 `DSH_E2E_NO_SWEEP=1`。手动清理：`npx dsh-isolated-env clean --dry-run` / `clean` / `slots` / `reset-slots`。`DSH_E2E_DRY_RUN=1` 时只报告 `wouldRemove` 计划，不计成已删除或已释放。
- **并发上限**：`run` 默认经过全局 N 槽信号量（`%TEMP%/dsh-e2e-slots/`，跨进程/worktree 有效），容量按 CPU 折算 2–8；`--max-parallel N` 或 `DSH_E2E_MAX_PARALLEL` 覆盖，`0` = 不限制。
- **Node >= 22.15.0**（stdio 解码用到 `node:zlib` 的 zstd API）。
- 上下文型 UI（只在子会话渲染）：用其客户端注入的 `style[data-plugin]` 做"已装载"smoke（`h.smoke`）。
- Linux 需 chromium 系统库 + `fonts-noto-cjk`；只作 devDependency，不进插件发布产物。
