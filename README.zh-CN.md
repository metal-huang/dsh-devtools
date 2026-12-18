# dsh-plugin-toolchain

[English](./README.md) | 简体中文

**面向 DeepSeek Harness（DSH）插件作者的端到端测试、隔离运行环境、性能基准与质量门禁工具链。**

本仓库既提供**统一轻量 DSH 插件入口（`dsh-plugin-toolchain`）**，也提供面向插件作者的可组合 `devDependencies` 与 CLI，服务于开发、测试、诊断与 CI 发版全流程——区别于普通用户在 DSH 运行时安装的 Profiler、Token 观测或 MCP 调试面板类 DevTools 插件。14 个可组合包，一个目标：让插件验证从靠猜变成可重复检查。

### 统一入口（推荐）

直接在 DSH 中安装轻量统一插件（内置 `dsh-plugin-toolchain` 技能 + 4 个纯只读 Agent 工具，零重型依赖、零安装脚本）：

```bash
dsh plugin add dsh-plugin-toolchain
```

也可跨 Agent 安装技能，或直接运行统一 CLI：

```bash
npx skills add metal-huang/dsh-plugin-toolchain
npx dsh-plugin-toolchain list
npx dsh-plugin-toolchain publish-check --dir . --pack
```

### 重型 E2E 运行器（按需调用）

```bash
npm i -D dsh-plugin-e2e        # DSH 插件的端到端测试
npx dsh-plugin-e2e install-browser
npx dsh-plugin-e2e init        # 生成 e2e.config.mjs + spec 骨架
npx dsh-plugin-e2e run         # 隔离 dsh web + mock 模型 + Playwright
```

## 适用场景

- **想在 DSH 里一次装齐工具链技能、4 个只读诊断/检查工具与统一 CLI？** → **[`dsh-plugin-toolchain`](./packages/dsh-plugin-toolchain)**（`dsh plugin add dsh-plugin-toolchain`，内置原生 `SkillProvider` 与 4 个只读工具，零 Playwright/浏览器重依赖）。
- **需要临时隔离 DSH 实例，不想污染本机真实 `~/.dsh`？** → [`dsh-isolated-env`](./packages/dsh-isolated-env)（临时 `DSH_HOME`、shipped profile、插件接线、mock provider、预置工作区、安全清理与并发闸门）。
- **要在本地和 CI 跑可重复的浏览器 / HTTP / stdio 端到端测试？** → [`dsh-plugin-e2e`](./packages/dsh-plugin-e2e)（隔离 `dsh web` + 脚本化 mock 模型 + Playwright + 截图/trace/断言）。
- **需要量化插件给每轮对话带来的耗时开销？** → [`dsh-plugin-bench`](./packages/dsh-plugin-bench)（按 E2E 配置连跑 N 次，统计 min/mean/p50/p95/max 延迟并与基线对比）。
- **插件装好了，但界面里没生效？** → [`dsh-plugin-diagnose`](./packages/dsh-plugin-diagnose)（检查依赖、链接、`dsh.bundle`、patch、`client.js` 与官方 `--dump-config` 告警）。
- **准备发 npm 或在 Windows / Linux / macOS 跨系统协作？** → [`dsh-plugin-publish-check`](./packages/dsh-plugin-publish-check)（校验元数据、bin shebang 与真实打包入口）与 [`dsh-plugin-gate-kit`](./packages/dsh-plugin-gate-kit)（拦截跨 OS 原生 `node_modules` 错位）。

## 包一览

### 统一入口

| 包 | 做什么 |
|---|---|
| **[dsh-plugin-toolchain](./packages/dsh-plugin-toolchain)** | 统一轻量 DSH 插件入口（`dsh plugin add dsh-plugin-toolchain`）：原生 `SkillProvider`、4 个只读 Agent 工具（`diagnose` / `publish-check` / `compat` / `preflight`）与统一 CLI。零重依赖。 |

### 核心

| 包 | 做什么 |
|---|---|
| **[dsh-plugin-e2e](./packages/dsh-plugin-e2e)** | E2E 运行器：隔离 `dsh web` + 脚本化 mock 模型 + Playwright + 感知（事件/截图/trace/断言）。四条通道：`browser`、`http`、`stdio`、`desktop`。 |
| [dsh-isolated-env](./packages/dsh-isolated-env) | 以编程方式起隔离 DSH 环境：临时 `DSH_HOME`、shipped profile、插件接线、mock provider、seed 工作区、token URL。一次调用启停。同时提供**全局并发闸门**与**临时目录清理**。 |
| [dsh-llm-mock](./packages/dsh-llm-mock) | 自包含、OpenAI 兼容、可脚本化的 mock 模型服务。不需要 DSH 源码树，不需要真 key。序列：`success` / `stall` / `tool_call`。 |
| [dsh-plugin-compat](./packages/dsh-plugin-compat) | DSH 版本探测、能力指纹、以及可复用的 profile/插件文件检查（其他工具都建在它上面）。 |
| [dsh-plugin-diagnose](./packages/dsh-plugin-diagnose) | 回答"插件装了但没生效"：依赖、链接、`dsh.bundle`、patch 文件、`client.js`，外加官方 `--dump-config` 的警告。 |
| [dsh-plugin-ui-actions](./packages/dsh-plugin-ui-actions) | DSH UI 的 Playwright 动作库：启动、关引导弹窗、写 localStorage 开关、拦请求 mock、键入草稿、点击/等待、几何测量、像素金标准、aria 快照。 |
| [dsh-session-assert](./packages/dsh-session-assert) | 解码多帧 zstd 会话日志并做断言（`turn/end`、`assistant`、`contains`）——给开发者和 CI 用。 |

### 工具

| 包 | 做什么 |
|---|---|
| [dsh-plugin-scaffold-kit](./packages/dsh-plugin-scaffold-kit) | 生成新的 DSH UI 插件仓库骨架：bundle 清单、`cordis.patch.yml`、host/client 两半、构建脚本、最小 e2e 配置、门禁 preflight。 |
| [dsh-plugin-testkit](./packages/dsh-plugin-testkit) | 在沙箱里单测插件的客户端半侧（假 `window.__ModuleLoader__` + React 桩），捕获 slot 注册并断言。不开浏览器的快速测试。 |
| [dsh-plugin-bench](./packages/dsh-plugin-bench) | 量插件每轮的耗时：跑 e2e 配置 N 次，给出 min/mean/p50/p95/max 延迟与通过率，可选与基线对比。 |
| [dsh-plugin-publish-check](./packages/dsh-plugin-publish-check) | 发布前体检：元数据、入口/bin/files 目标**是否真存在且真打进包**、`dsh.bundle` + patch + `client.js`、运行时依赖，可选 `npm pack` 试打包。 |
| [dsh-plugin-gate-kit](./packages/dsh-plugin-gate-kit) | 跨 OS 原生包 preflight（就是"`node_modules` 被另一个系统装过"那个经典坑）+ `init` 往仓库里铺 `gate/preflight.mjs`。 |
| [dsh-plugin-repro](./packages/dsh-plugin-repro) | 收集可复现包用于报 bug：版本、环境（**已脱敏**）、插件 `package.json`、profile 诊断、可选 e2e 日志。 |

## 环境要求

- **Node >= 22.15.0**（会话日志解码用到 `node:zlib` 的 zstd API，该 API 自 v22.15 / v23.8 起提供）。
- 任何要起实例的功能都需要 DSH 运行时：设置 `DSH_CLI`（或让 `dsh` 在 `PATH` 上）。
- `browser` 通道需要浏览器：默认自带 Chromium（`npx dsh-plugin-e2e install-browser`，`channel: 'chromium'`），或用系统 Edge（`channel: 'msedge'`）。

## 典型用法

**从零起一个新插件**
```bash
npx dsh-plugin-scaffold-kit init --dir ./my-plugin --name dsh-my-plugin
cd my-plugin && npm install && npm run build
npx dsh-plugin-e2e run
```

**查插件到底有没有接上**
```bash
npx dsh-plugin-diagnose --profile-dir ~/.dsh/profiles/web --plugin dsh-my-plugin
```

**发布前自查**
```bash
npx dsh-plugin-publish-check check --dir . --pack
```

**安全地报 bug**
```bash
npx dsh-plugin-repro collect --plugin . --profile-dir ~/.dsh/profiles/web --dsh "$DSH_CLI"
```

## 可直接粘贴到插件仓库 AGENTS.md / CLAUDE.md 的片段

如果你使用编码 Agent 维护自己的 DSH 插件，可直接将下面片段粘贴到插件仓库的 `AGENTS.md` 或 `CLAUDE.md`：

```markdown
## DSH 插件开发工具链（`dsh-plugin-toolchain`）
- 初始化新 UI 插件骨架：`npx dsh-plugin-scaffold-kit init --dir . --name <pkg>`
- 跨平台原生依赖预检（防跨 OS `node_modules` 错位）：`npx dsh-plugin-gate-kit preflight`
- 排查前先确认 DSH 运行时兼容：`npx dsh-plugin-compat check`
- 诊断“插件已安装但未生效”：`npx dsh-plugin-diagnose --profile-dir <profile> --plugin <pkg>`
- 运行隔离 E2E（禁止直连真实 `~/.dsh`，禁止手写临时目录删除）：`npx dsh-plugin-e2e run`
- 测量插件每轮耗时并与基线对比：`npx dsh-plugin-bench run --config e2e.config.mjs --runs 5`
- 发版前元数据与打包契约校验：`npx dsh-plugin-publish-check check --dir . --pack`
- 收集脱敏 bug 复现包：`npx dsh-plugin-repro collect --plugin . --profile-dir <profile>`
```

## 本仓库自身

```bash
pnpm install
pnpm run check          # 门禁：preflight + 依赖 + lint + 重复 + 格式 + 测试 + 发布契约 CLI 逐包自检（selfcheck）+ 消费者冒烟
pnpm run selfcheck      # 吃自己的狗粮：对每个包跑 publish-check
pnpm run e2e:smoke      # 一键 e2e 冒烟：scaffold→build→e2e 闭环，全程安全路径、自动建/清临时目录
pnpm run publish:plan   # 按依赖拓扑序的发布计划（不联网）
pnpm run publish:dry    # 逐包 npm publish --dry-run
pnpm run publish:packages  # 真发布，按依赖序，失败即停
```

**`e2e:smoke` 验证的边界**：它用本仓库 `scaffold-kit` 临时生成一个插件，再用本仓库的 E2E/mock 工具驱动真实隔离 DSH 与浏览器。这是**工具链自举闭环**，不是本仓库产品自测——被测插件不是本仓库任何发布包，不能据此宣称本仓库自身产品功能已有 E2E 覆盖。

- `gate/` —— 本仓库自己的门禁（lint / 重复代码 / 格式 / 依赖边 / 消费者冒烟）。
- `docs/` —— 实现说明（`docs/impl/`）与 E2E 测试规范/CI 模板（`docs/test/`）。
- `AGENTS.md` —— 在本仓库工作的 agent 与人的规则。

## 关于安全

- 会删目录的工具**只动自己的临时前缀**（`dsh-isolated-env-*`、`dsh-e2e-stdio-*`）。你显式指定的 home（`home` / `DSH_E2E_HOME`）**永不删除**——这条保护是全局登记的，跨进程也成立。
- `dsh-plugin-repro` 输出前会脱敏常见密钥形态，但属**启发式**：把复现包贴到公开 issue 前请人工复核。
- 并行的 e2e 运行受全机器范围的槽位信号量约束（`%TEMP%/dsh-e2e-slots/`）；可用 `DSH_E2E_MAX_PARALLEL` 覆盖。

## 许可证

MIT
