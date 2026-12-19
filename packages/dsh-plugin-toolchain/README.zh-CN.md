# dsh-plugin-toolchain

[English](./README.md) | 简体中文

**DeepSeek Harness（DSH）插件工程化与安装前体检工作台：与官方创造模式（`dsh-doc`）互补协作的原生 `SkillProvider`、7 个纯只读 Agent 工具、嵌入官方插件页的「体检与开发」工作台 UI、统一 `create` / `graduate` / `verify` 闭环与 CLI。**

与官方创造模式（`dsh-doc` + `cordis_inspect` + `plugin_manager`）分工互补、绝不抢入口：
- **安装之前**：零代码执行静态安全审计（`audit` + 官方插件页详情体检卡），装前先看清安装脚本、原生二进制与包体大小；
- **创造之后**：用 `graduate` 把官方创造模式在 `.dsh-created-plugins/<id>` 生成的原型无损导出为独立工程，或用 `create` 从空目录一键生成 3 套 DSH 0.3 合规模板；
- **发布之前**：用 `verify` 在一次性隔离 Worker 里跑通静态检查、单测与插件加载探针，配合压测和发版门禁。

在 DSH 宿主内安装它零浏览器二进制、零 Playwright 重依赖、零安装期脚本（仅依赖同仓 6 个纯 JS 轻量子包；`client.js` gzip 不足 8 KiB 且零官方 Client 内部包运行时依赖）。

## 四层架构与三档分发

| 层级 | 职责边界 | 包含包 |
|---|---|---|
| **L0 统一入口** | 装在 DSH 宿主内的纯 JS 插件（`SkillProvider`、7 个只读工具、官方插件页工作台 UI、统一 CLI） | `dsh-plugin-toolchain` |
| **L1 静态、安全与脚手架** | 零代码执行验货、发版契约校验、DSH 兼容探测、profile 诊断、跨 OS 预检、脱敏复现包、三模板脚手架 | `dsh-plugin-publish-check`、`dsh-plugin-compat`、`dsh-plugin-diagnose`、`dsh-plugin-gate-kit`、`dsh-plugin-repro`、`dsh-plugin-scaffold-kit` |
| **L2 状态隔离与 Mock** | 软件状态隔离（临时 `DSH_HOME`/端口/profile）、可脚本化 mock LLM、客户端单测沙箱、zstd 日志断言 | `dsh-isolated-env`、`dsh-llm-mock`、`dsh-plugin-testkit`、`dsh-session-assert` |
| **L3 浏览器 E2E 与基准** | Playwright 多通道 E2E 运行器、DSH Web UI 动作库与交替配对 A/B 延迟基准 | `dsh-plugin-e2e`、`dsh-plugin-ui-actions`、`dsh-plugin-bench` |

| 分档 | 安装位置 | 命令 | 包含依赖 |
|---|---|---|---|
| **`host`** | DSH 宿主 profile（普通用户与插件作者） | `dsh plugin add dsh-plugin-toolchain` | `dsh-plugin-toolchain`（仅随包携带 L1 纯 JS 轻量包） |
| **`minimal`** | 目标插件仓 `devDependencies`（零浏览器依赖） | `npx dsh-plugin-toolchain init --dir . --profile minimal` | `dsh-plugin-testkit`、`dsh-isolated-env`、`dsh-llm-mock`、`dsh-session-assert`、`dsh-plugin-publish-check`、`dsh-plugin-gate-kit` |
| **`e2e`** | 目标插件仓 `devDependencies`（叠加在 `minimal` 之上） | `npx dsh-plugin-toolchain init --dir . --profile e2e` | `minimal` + `dsh-plugin-e2e`、`dsh-plugin-ui-actions`、`dsh-plugin-bench`、`playwright-core`（若缺 `dsh-e2e.config.mjs` 与 `e2e/smoke.spec.mjs` 则自动生成最小可运行模板） |

## 快速上手

### 1. 在 DSH 中安装（`host` 档）

```bash
dsh plugin add dsh-plugin-toolchain
```

兼容 DSH `0.2.x` 与 `0.3.x`（`engines.dsh: >=0.2.2-rc.5`）：顶层 `inject = []`，通过独立 `ctx.inject` 按需挂载 `skills` 与 `tools`。

### 2. 安装第三方插件前零执行验货

```bash
npx dsh-plugin-toolchain audit dsh-ops --deps-tree
```

也可在 DSH 中直接让 Agent 调用 `dsh_toolchain_audit_package`。它在纯 Node 中安全下载解包，不执行任何安装脚本，即可识别原生二进制（含改后缀/无后缀魔数命中）、可执行脚本、wasm、`node_modules` 夹带、高危原生依赖以及递归传递依赖安装钩子。

### 3. 在目标插件仓按档引导（`minimal` / `e2e`）

```bash
npx dsh-plugin-toolchain init --dir . --profile minimal --dry-run
npx dsh-plugin-toolchain init --dir . --profile minimal
pnpm install
```

需要浏览器 E2E（自动补齐 `dsh-e2e.config.mjs` 与 `e2e/smoke.spec.mjs`）与延迟基准时改用 `--profile e2e`（默认 `bench` 跑单配置延迟；对比基线时传 `--baseline <baseline.config.mjs> --interleaved`）。`init` 非破坏性合并 `devDependencies` 与脚本（除非显式 `--force`，绝不覆盖已有条目；已存在的 `dsh-e2e.config.mjs` 与 `e2e/smoke.spec.mjs` 始终保留）。

### 4. 跨 Agent 安装技能

```bash
npx skills add metal-huang/dsh-plugin-toolchain
# 或导出到本地技能目录：
npx dsh-plugin-toolchain skill install --dir ~/.agents/skills
```

## 内置 7 个纯只读 Agent 工具

全部 7 个工具绝不创建、修改或删除用户文件，绝不执行目标包脚本：

| 工具名 | 并发与执行特性 | 职责 |
|---|---|---|
| `dsh_toolchain_audit_package` | 始终并发安全；零执行远程解包或本地静态扫描；仅允许 `https://` 或本机 loopback `http://` registry；支持 `AbortSignal` 与 1–60s 超时 | 普通用户装前验货（`packageSpec`）或作者本地包体检（`dir`），可选静态传递依赖安装钩子扫描（`depsTree`）。 |
| `dsh_toolchain_project_plan` | 纯文件系统静态只读、始终并发安全 | 发现 `.dsh-created-plugins` 创造模式原型，或预览 `create` / `graduate` / `init` 工程计划（绝不写盘）。 |
| `dsh_toolchain_verify_plan` | 纯文件系统静态只读、始终并发安全 | 静态检查目标插件仓的单测、隔离加载与 E2E 就绪度并给出推荐验证命令（绝不执行目标代码）。 |
| `dsh_toolchain_diagnose` | 默认纯文件系统并发安全；传 `dump: true` 或 `dshCli` 时走独占异步可取消 `spawn`（15s 共享总超时）；缺 `dsh` 时显式返回 `dumpStatus: "skipped"` | 诊断目标 DSH profile 中插件为何未生效。 |
| `dsh_toolchain_publish_check` | 固定纯文件系统静态只读、并发安全；附带离线 `security` 风险摘要；绝不执行 `npm pack` 生命周期脚本 | 静态校验 npm 发布契约、DSH bundle 元数据与安全摘要。 |
| `dsh_toolchain_compat` | `mode: "manifest"`（默认）纯 FS 并发安全；`mode: "runtime"` 走独占异步可取消探测（15s 共享总超时、零临时目录） | 校验插件 DSH 兼容 manifest，或探测已安装 DSH CLI 版本与能力标志。 |
| `dsh_toolchain_preflight` | 纯文件系统静态只读、并发安全；缺 `node_modules` 时显式返回 `status: "skipped_no_node_modules"`（`checked: false`） | 检测目标目录 `node_modules` 中的跨 OS 原生可选依赖污染。 |

## 统一 CLI

```bash
npx dsh-plugin-toolchain create my-plugin --template host-tool --profile minimal  # 新建 DSH 0.3 工程（host-tool|ui-panel|fullstack）
npx dsh-plugin-toolchain graduate --list                                          # 列出 .dsh-created-plugins 创造模式原型
npx dsh-plugin-toolchain graduate my-page --name dsh-my-page --dir ./dsh-my-page  # 无损导出原型为独立工程（支持 --dry-run）
npx dsh-plugin-toolchain init --dir . --profile minimal                           # 非破坏性引导依赖与脚本（支持 --dry-run）
npx dsh-plugin-toolchain verify --dir . --unit --load                             # V0 静态 + V1 单测 + V2 一次性 Worker 隔离加载探针
npx dsh-plugin-toolchain audit <npm-spec> --deps-tree                             # 零执行装前安全验货（或 --dir <dir>）
npx dsh-plugin-toolchain publish-check --dir . --pack                             # 发布契约 + 安全体检 + 试打包
npx dsh-plugin-toolchain diagnose --profile-dir <dir> --plugin <pkg> --dump
npx dsh-plugin-toolchain compat --mode manifest --dir .                           # 或 --mode runtime / --mode fingerprint
npx dsh-plugin-toolchain preflight --dir .
npx dsh-plugin-toolchain matrix                                                   # 查看四层 14 包矩阵（别名：list）
npx dsh-plugin-toolchain tiers                                                    # 查看 host / minimal / e2e 三档清单
npx dsh-plugin-toolchain repro --plugin . --profile-dir <dir> --out .
npx dsh-plugin-toolchain skill print                                              # 或：skill install --dir ~/.agents/skills
```

为检查或引导子命令加上 `--json` 可输出结构化 JSON。

## 隔离边界与安全说明

- **软件状态隔离 vs. OS/硬件隔离**：`dsh-isolated-env` 隔离的是 `DSH_HOME`、profile 配置、工作区数据与本地端口，防止污染真实 `~/.dsh`，但它**不是** OS 安全沙盒（插件宿主代码仍以当前系统用户权限运行）。对不可信包或高危操作，请先用离线 `audit` 体检，需要动态运行验证时再放入 Windows Sandbox 或一次性云端 VM 等硬隔离环境。
- 禁止将自动化测试或探针指向用户真实 `~/.dsh`。
- 禁止在外部脚本中手写删除命令（禁止 `Remove-Item`、`rm -rf`）或 PowerShell `$home = ...` 变量赋值，临时目录清理一律交给 `safeRemoveHome`。
- `repro` 脱敏属启发式策略，公开贴到 issue 前请人工复核生成文件。

## 许可证

MIT
