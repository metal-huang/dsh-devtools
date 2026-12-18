# dsh-plugin-e2e

[English](./README.md) | 简体中文

插件无关的 DSH 插件端到端测试。同一套引擎编排**隔离 `dsh web` + 脚本化 mock 模型 + Playwright 浏览器 + 感知**；你的插件仓库只需提供 `e2e.config.mjs` 和一个 spec。

> 属于 [**dsh-plugin-toolchain**](https://github.com/metal-huang/dsh-plugin-toolchain) —— 面向 DeepSeek Harness（DSH）插件作者的 13 包测试、隔离运行环境、性能基准与质量门禁工具链。

| 阶段 | 工具包 |
|---|---|
| **脚手架与单测** | [dsh-plugin-scaffold-kit](https://www.npmjs.com/package/dsh-plugin-scaffold-kit) · [dsh-plugin-testkit](https://www.npmjs.com/package/dsh-plugin-testkit) |
| **隔离环境与 E2E** | **dsh-plugin-e2e**（当前包） · [dsh-isolated-env](https://www.npmjs.com/package/dsh-isolated-env) · [dsh-llm-mock](https://www.npmjs.com/package/dsh-llm-mock) · [dsh-plugin-ui-actions](https://www.npmjs.com/package/dsh-plugin-ui-actions) · [dsh-session-assert](https://www.npmjs.com/package/dsh-session-assert) |
| **基准与诊断** | [dsh-plugin-bench](https://www.npmjs.com/package/dsh-plugin-bench) · [dsh-plugin-compat](https://www.npmjs.com/package/dsh-plugin-compat) · [dsh-plugin-diagnose](https://www.npmjs.com/package/dsh-plugin-diagnose) · [dsh-plugin-repro](https://www.npmjs.com/package/dsh-plugin-repro) |
| **发布与门禁** | [dsh-plugin-publish-check](https://www.npmjs.com/package/dsh-plugin-publish-check) · [dsh-plugin-gate-kit](https://www.npmjs.com/package/dsh-plugin-gate-kit) |

```bash
npm i -D dsh-plugin-e2e
npx dsh-plugin-e2e install-browser   # 一次性：自带 Chromium（或用 channel:'msedge' 走系统 Edge）
npx dsh-plugin-e2e init              # 生成 e2e.config.mjs + e2e/e2e.spec.mjs
npx dsh-plugin-e2e run               # 默认读 ./e2e.config.mjs
```

## 命令

| 命令 | 作用 |
|---|---|
| `run --config <file>` | 跑 spec。选项：`--channel msedge\|chromium`、`--plugin <dir>`、`--spec <file>`、`--json`、`--keep-home`、`--keep-on-failure`、`--max-parallel N`、`--no-sweep` |
| `install-browser` | 安装 Playwright Chromium（调 `playwright-core` 的 CLI，不需要额外的 `playwright` 包） |
| `init --dir <dir>` | 生成 `e2e.config.mjs` + `e2e/e2e.spec.mjs` 骨架 |
| `mock-server` | 启动自带的 OpenAI 兼容 mock 服务 |
| `print-skill` | 打印随包发布的作者 skill |
| `install-skill --dir <dir>` | 把 skill 复制进你的项目 |

退出码：`0` = PASS，`1` = FAIL，`2` = 用法错误。

## `e2e.config.mjs`

```js
export default {
  plugin: '.',                       // 目标插件目录（含 package.json + dsh.bundle）
  spec: 'e2e/preview-dock.spec.mjs',
  out: '.tmp/e2e',                   // 截图 / trace / events
  channel: 'chromium',               // 'chromium'（自带，需 install-browser；默认）| 'msedge'（系统 Edge）
  // lane: 'browser',                // 'browser'（默认）| 'http' | 'stdio' | 'desktop'
  // trace: 'on-failure',            // 'always' | 'off'
  // failOnPageError: false,         // true：出现 pageerror / console.error 判失败
  // dshCli: 'C:/path/to/dsh.cmd',   // 默认取 DSH_CLI，否则 PATH 上的 dsh/dsh.cmd
  // home: '/abs/path',              // 显式 DSH_HOME；登记后由本库 sweep 跳过
  // maxParallel: 4,                 // 并发槽容量；0 = 不限（默认按 CPU 折算 2–8）
  // keepHome: false,                // 保留自建的临时 home（排查用）
  // keepOnFailure: false,           // 失败时保留实例，URL 在 summary.url
}
```

### 全部配置字段

| 字段 | 默认 | 说明 |
|---|---|---|
| `plugin` | **必填** | 目标插件目录 |
| `spec` | `e2e/spec.mjs` | spec 文件 |
| `out` | `.tmp/e2e` | 截图 / trace / events 落这里 |
| `lane` | `'browser'` | `browser` / `http` / `stdio` / `desktop` |
| `channel` | `chromium` | `chromium`（自带，需 `install-browser`）/ `chrome`（系统 Chrome，GitHub CI 使用）/ `msedge`（系统 Edge） |
| `headless` | `true` | 建议显式 `true`：可见浏览器烧 CPU、抢焦点 |
| `trace` | `'on-failure'` | `always` / `off` |
| `failOnPageError` | `false` | `true` 时 pageerror / console.error 判失败 |
| `dshCli` | `DSH_CLI` 或 PATH | dsh 可执行文件 |
| `home` | 自建临时目录 | 显式 `DSH_HOME`；登记后由本库清理路径跳过 |
| `maxParallel` | 按 CPU 折算 | 并发槽容量，`0` = 不限 |
| `keepHome` | `false` | 保留**自建**的临时 home |
| `keepOnFailure` | `false` | 失败时保留实例，并登记其 home 供后续 sweep 跳过 |
| `mock` | `browser` 默认启动 | `{ sequence, successText, toolName, toolArguments }`；`browser` 通道据此真起自带 `dsh-llm-mock`（`http`/`stdio` 也用）。设为 `false` 时 `browser` 通道不启 mock（死端口，仅解锁输入框） |
| `desktopExe` | `DSH_DESKTOP_EXE` | `desktop` 通道的打包版 DSH 可执行文件 |

## ⚠️ 临时目录与清理（会删文件，务必看）

`run` 会创建临时 `DSH_HOME`，**跑完自动清理残留**：

| 情形 | 行为 |
|---|---|
| 不设 `home`（自建临时目录） | 跑完（成功或失败）**删除** |
| 不设 `home` 且 `keepHome: true` | 保留 |
| 失败且 `keepOnFailure: true` | 保留并登记（便于人工接手） |
| **设了 `home`（或环境变量 `DSH_E2E_HOME`）** | 本库清理/sweep 跳过，并做跨进程登记 |

自动清理只针对**比本次运行更早**的残留，且只清本库前缀（`dsh-isolated-env-` / `dsh-e2e-stdio-`），DSH 自身的 `dsh-acl-*` 等目录不在候选范围内。设置 `DSH_E2E_DRY_RUN=1` 时，CLI 只报告 `wouldRemove` 计划，不执行删除，也不把计划容量计成已释放。关闭方式：

```bash
npx dsh-plugin-e2e run --no-sweep          # 仅本次
DSH_E2E_NO_SWEEP=1 npx dsh-plugin-e2e run  # 环境变量
```

手动查看 / 清理：

```bash
npx dsh-isolated-env clean --dry-run   # 先看会删什么
npx dsh-isolated-env clean             # 真删
npx dsh-isolated-env slots             # 看并发槽占用
```

## 并发控制

反复或并行跑会打满机器（CPU 峰值）。`run` 默认经过**全机器范围的 N 槽信号量**（`%TEMP%/dsh-e2e-slots/`，跨进程 / 跨 worktree 有效）：

```bash
npx dsh-plugin-e2e run --max-parallel 5    # 指定容量
DSH_E2E_MAX_PARALLEL=3 npx dsh-plugin-e2e run
npx dsh-plugin-e2e run --max-parallel 0    # 0 = 不限（慎用）
```

满了会排队（默认 600s 超时）；持有者进程已死时槽自动回收，等待仍可能以明确的超时错误结束。

## 写 spec

CLI 会注入上下文，直接 `export default async function` 即可，**不需要 import**：

```js
export default async function ({ page, h, expect, expectClose }) {
  await h.enableSetting(page, 'myplugin.someFlag', '1')
  await h.mockPost(page, '**/myplugin/api', { ok: true, text: '...' })
  await h.typeDraft(page, '草稿内容')
  await h.clickAttr(page, 'data-myplugin-btn')
  const g = await h.rects(page, '.my-preview', '[data-composer-card]')
  expectClose(g.widthDiff, 0, 2, '预览宽度应等于输入框卡片')
  await h.shot('result')                    // h.shot(name) -> out/result.png
}
```

> 也支持 `import { defineSpec } from 'dsh-plugin-e2e'` 包裹（恒等函数，仅为可读性）。

`browser` 通道的上下文还带 `mock`——真实 `dsh-llm-mock` 实例（`{ url, port, requests, close }`），`mock: false` 时为 `null`。用 `h.typeDraft(page, text)` 输入，`page.keyboard.press('Enter')` 发送，再断言 `mock.requests` 与页面上的回复。

### `h` 助手

`enableSetting` / `mockPost` / `typeDraft` / `clickAttr` / `click(sel)` / `waitFor(sel)` / `smoke(attr)` / `rects` / `shot(name)` / `golden(name)` / `aria(name)` / `dismissOnboarding`

- `http` 通道：`h.post(path, body)` / `h.get(path)`
- `stdio` 通道：`h.prompt(text)` → `{ turnEnd, events, mockRequests }`；`h.readLog(sessionId)`

注意参数形状：`enableSetting(page, key, value)`、`mockPost(page, pattern, body, status)`、`typeDraft(page, text)`、`clickAttr(page, attr)`、`rects(page, prevSel, cardSel)` 接收 `page` 首参。而 `click(sel)`、`waitFor(sel)`、`smoke(attr)` 在 `h` 上**已预绑定 page**（底层 `dsh-plugin-ui-actions` 的函数确实要 `page` 首参，`h` 只是省了你传）。

## 四条通道

| 通道 | 做什么 |
|---|---|
| `browser`（默认） | Playwright 真 GUI，由默认真起、可脚本化的 `dsh-llm-mock` 驱动；含 `golden` 像素比对（**容差**：默认允许 0.2% 像素差 + 稳定化）与 `aria` 快照断言 |
| `http` | headless：自带 mock 当模型，直接 POST 插件 host 路由（无浏览器、秒级） |
| `stdio` | shipped `sdk` profile 经 stdio JSON-RPC 驱动；证据取自事件流与磁盘会话日志 |
| `desktop`（实验） | Playwright `_electron` 启动打包版 DSH 桌面；需 `desktopExe` + 装好插件的隔离 home |

## 感知产物（`out/`）

`events.json`、`summary.json`（lane / failed / url / pageErrors / consoleErrors）、每步 `*.png`、失败时的 `trace.zip`。

## 环境前置

- 需 DSH 运行时：设置 `DSH_CLI`（Windows 桌面版通常在 `...\resources\runtime\cli\bin\dsh.cmd`）。
- **Node >= 22.15.0**（stdio 通道解码会话日志用到 `node:zlib` 的 zstd API，该 API 自 v22.15 / v23.8 起提供）。
- Linux：装 `@deepseek-ai/dsh@<钉版本>`、Chromium 系统库、`fonts-noto-cjk`（否则中文截图是豆腐块）。

## 边界

不 vendor harness、不依赖 DSH 源码树、仅作 devDependency。每次 run 独立 `DSH_HOME` + 随机端口，多项目 / 并行互不干扰。`browser` 通道默认真起可脚本化的 `dsh-llm-mock`（可用 `mock` 配置），模型会真回复；设 `mock:false` 则回落到只解锁输入框的死端口 mock。

## 许可证

MIT
