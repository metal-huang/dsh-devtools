# dsh-plugin-toolchain

[English](./README.md) | 简体中文

**面向 DeepSeek Harness（DSH）的四层 14 包插件工程工具链：覆盖装前离线安全验货、软件状态隔离测试、浏览器 E2E 与交替配对 A/B 基准。**

只需记住一个包名：**`dsh-plugin-toolchain`**。它既是装在 DSH 宿主内的极轻纯 JS 入口（原生 `SkillProvider` + 5 个只读 Agent 工具 + 统一 CLI，零浏览器与原生编译依赖），也能在目标插件仓库按需引导 `minimal` / `e2e` 两档测试依赖。

## 快速上手（一个入口，三档按需安装）

### 1. 在 DSH 宿主安装（`host` 档 — 普通用户与插件作者通用）

```bash
dsh plugin add dsh-plugin-toolchain
```

自动挂载内置 `dsh-plugin-toolchain` 技能与 5 个纯只读 Agent 工具（`dsh_toolchain_audit_package`、`dsh_toolchain_diagnose`、`dsh_toolchain_publish_check`、`dsh_toolchain_compat`、`dsh_toolchain_preflight`），不引入 Playwright 或安装脚本。

### 2. 装前离线安全验货（零代码执行）

```bash
npx dsh-plugin-toolchain audit <npm包名或spec> --deps-tree
```

纯 Node 安全下载并解包校验，不执行任何生命周期脚本：检出原生二进制与改后缀魔数命中、可执行脚本、wasm、`node_modules` 夹带、高危原生依赖以及递归传递依赖安装钩子。

### 3. 在插件仓库按档引导测试工具（`minimal` / `e2e` 档）

```bash
# 轻量纯 Node 开发测试档（零浏览器依赖）
npx dsh-plugin-toolchain init --dir . --profile minimal

# 全量浏览器 E2E + 交替配对 A/B 基准档（叠加在 minimal 之上）
npx dsh-plugin-toolchain init --dir . --profile e2e
pnpm install
```

跨 Agent 安装技能与查看架构矩阵：

```bash
npx skills add metal-huang/dsh-plugin-toolchain
npx dsh-plugin-toolchain matrix
npx dsh-plugin-toolchain tiers
```

## 四层架构（14 个包）

### L0 — 统一宿主入口

| 包 | 做什么 |
|---|---|
| **[dsh-plugin-toolchain](./packages/dsh-plugin-toolchain)** | 纯 JS 统一 DSH 插件入口（`dsh plugin add dsh-plugin-toolchain`）：原生 `SkillProvider`、5 个只读 Agent 工具、`minimal`/`e2e` 工作区引导器与统一 CLI。零重依赖。 |

### L1 — 静态与安全体检（随 `dsh-plugin-toolchain` 内置）

| 包 | 做什么 |
|---|---|
| [dsh-plugin-publish-check](./packages/dsh-plugin-publish-check) | 发布契约体检、离线二进制魔数/脚本/安装钩子/`node_modules` 安全扫描、传递依赖安装钩子递归扫描与零执行 npm 包验货（`auditNpmPackage`）。 |
| [dsh-plugin-compat](./packages/dsh-plugin-compat) | DSH 版本探测、能力指纹与可复用的 profile/插件文件检查。 |
| [dsh-plugin-diagnose](./packages/dsh-plugin-diagnose) | 诊断“插件已安装但未生效”：依赖、链接、`dsh.bundle`、`cordis.patch.yml`、client 产物及 `--dump-config` 告警。 |
| [dsh-plugin-gate-kit](./packages/dsh-plugin-gate-kit) | 跨 OS 原生 `node_modules` 预检与 `gate/preflight.mjs` 模板生成。 |
| [dsh-plugin-repro](./packages/dsh-plugin-repro) | 收集脱敏 bug 复现包（版本、环境、manifest、诊断与可选 E2E 日志）。 |

### L2 — 软件状态隔离与 Mock（`minimal` 档）

| 包 | 做什么 |
|---|---|
| [dsh-isolated-env](./packages/dsh-isolated-env) | 编程式**软件状态隔离**：临时 `DSH_HOME`、shipped profile、插件接线、mock provider、预置工作区、全局并发闸门与 `safeRemoveHome` 清理（仅隔离配置/数据/端口，**非** OS 安全沙盒）。 |
| [dsh-llm-mock](./packages/dsh-llm-mock) | 自包含、OpenAI 兼容的可脚本化 mock LLM 服务（`success` / `stall` / `tool_call`），无需 DSH 源码树或真实 key。 |
| [dsh-plugin-testkit](./packages/dsh-plugin-testkit) | 无浏览器客户端半侧单测沙箱（模拟 `window.__ModuleLoader__` + React 桩），快速断言 slot 注册。 |
| [dsh-session-assert](./packages/dsh-session-assert) | 多帧 zstd 会话日志解码与结构化断言（`turn/end`、`assistant`、`contains`）。 |
| [dsh-plugin-scaffold-kit](./packages/dsh-plugin-scaffold-kit) | 生成新 DSH UI 插件仓库骨架：bundle 清单、`cordis.patch.yml`、host/client 两半、构建脚本、E2E 配置与 preflight 门禁。 |

### L3 — 浏览器 E2E 与配对基准（`e2e` 档）

| 包 | 做什么 |
|---|---|
| **[dsh-plugin-e2e](./packages/dsh-plugin-e2e)** | 多通道 E2E 运行器（`browser`、`http`、`stdio`、`desktop`）：隔离 `dsh web` + mock LLM + Playwright + 截图/trace/断言。 |
| [dsh-plugin-ui-actions](./packages/dsh-plugin-ui-actions) | DSH Web UI 的 Playwright 动作库：去引导、草稿、几何测量、金标准像素与 aria 快照。 |
| [dsh-plugin-bench](./packages/dsh-plugin-bench) | 每轮延迟基准测试（min / mean / trimmed mean / p50 / p95 / max / IQR），支持 `--interleaved` 交替配对 A/B 基线对比，抑制串行漂移噪声。 |

## 环境要求

- **Node >= 22.15.0**（`dsh-session-assert` 依赖 `node:zlib` 的 zstd API）。
- **pnpm**（本仓库声明 `packageManager: pnpm@11.1.3`）。
- 需要启动 DSH 实例的命令需配置 `DSH_CLI`（或将 `dsh` 加入 `PATH`）。
- `browser` 通道需要浏览器：默认 Chromium（`pnpm exec dsh-plugin-e2e install-browser`，`channel: 'chromium'`）或系统 Edge（`channel: 'msedge'`）。

## 典型用法

**安装第三方插件前做零执行验货**
```bash
npx dsh-plugin-toolchain audit <pkg> --deps-tree
```

**初始化插件仓测试档并做发版体检**
```bash
npx dsh-plugin-toolchain init --dir . --profile minimal
pnpm install
pnpm run preflight
pnpm run check:publish
```

**运行浏览器 E2E 与交替配对 A/B 基准**
```bash
npx dsh-plugin-toolchain init --dir . --profile e2e
pnpm install
pnpm exec dsh-plugin-e2e install-browser
pnpm run test:e2e
npx dsh-plugin-bench run --config dsh-e2e.config.mjs --baseline base.config.mjs --runs 5 --interleaved
```

**诊断未生效插件或收集脱敏复现包**
```bash
npx dsh-plugin-toolchain diagnose --profile-dir <profileDir> --plugin dsh-my-plugin --dump
npx dsh-plugin-toolchain repro --plugin . --profile-dir <profileDir> --dsh "$DSH_CLI"
```

## 可直接粘贴到插件仓库 AGENTS.md / CLAUDE.md 的片段

```markdown
## DSH 插件工具链（`dsh-plugin-toolchain`）
- 查看四层矩阵与三档清单：`npx dsh-plugin-toolchain matrix` / `npx dsh-plugin-toolchain tiers`
- 装前 / 发版前零执行安全验货：`npx dsh-plugin-toolchain audit --dir . --deps-tree`
- 非破坏性引导开发测试档：`npx dsh-plugin-toolchain init --dir . --profile minimal`（或 `--profile e2e`）
- 跨 OS 原生依赖预检：`npx dsh-plugin-toolchain preflight --dir .`
- 校验 DSH manifest 或运行时兼容：`npx dsh-plugin-toolchain compat --mode manifest --dir .`
- 诊断“插件已安装但未生效”：`npx dsh-plugin-toolchain diagnose --profile-dir <profile> --plugin <pkg> --dump`
- 运行状态隔离 E2E（禁止直连真实 `~/.dsh`，禁止手写临时目录删除）：`npx dsh-plugin-e2e run`
- 运行交替配对 A/B 基准对比：`npx dsh-plugin-bench run --config dsh-e2e.config.mjs --baseline base.config.mjs --runs 5 --interleaved`
- 发版契约、安全与试打包校验：`npx dsh-plugin-toolchain publish-check --dir . --pack`
- 收集脱敏 bug 复现包：`npx dsh-plugin-toolchain repro --plugin . --profile-dir <profile>`
```

## 本仓库自身

```bash
pnpm install
pnpm run check          # 门禁：preflight + 依赖 + 包契约 + 脚本安全 + lint + 重复 + 格式 + 测试 + selfcheck + 消费者冒烟
pnpm run selfcheck      # 吃自己的狗粮：对每个包跑 publish-check
pnpm run e2e:smoke      # 一键 e2e 冒烟：scaffold→build→e2e 闭环，全程安全路径、自动建/清临时目录
pnpm run publish:plan   # 按依赖拓扑序的发布计划（不联网）
pnpm run publish:dry    # 逐包 npm publish --dry-run
pnpm run publish:packages  # 真发布，按依赖序，失败即停
```

**`e2e:smoke` 验证的边界**：它用本仓库 `scaffold-kit` 临时生成一个插件，再用本仓库的 E2E/mock 工具驱动真实隔离 DSH 与浏览器。这是**工具链自举闭环**，不是本仓库自身发布包的产品自测。

## 隔离边界与安全说明

- **软件状态隔离 vs. OS/硬件隔离**：`dsh-isolated-env` 隔离的是 `DSH_HOME`、profile 配置、工作区数据与本地端口，防止污染真实 `~/.dsh`，但**不会**限制已加载 Host 插件代码的操作系统权限。动态运行不可信插件或破坏性测试时，请使用 Windows Sandbox 或一次性云端 VM 等硬隔离环境。
- 会删目录的工具只触及自身临时前缀（`dsh-isolated-env-*`、`dsh-e2e-stdio-*`）。显式指定的 home（`home` / `DSH_E2E_HOME`）会全局登记并**永不删除**。
- `dsh-plugin-repro` 的脱敏属启发式策略，公开发布前请人工复核。
- 并行 E2E 运行受全机器槽位信号量约束（`%TEMP%/dsh-e2e-slots/`）；可用 `DSH_E2E_MAX_PARALLEL` 覆盖。

## 许可证

MIT
