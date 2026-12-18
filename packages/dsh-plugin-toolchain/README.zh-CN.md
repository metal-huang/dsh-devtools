# dsh-plugin-toolchain

[English](./README.md) | 简体中文

**DeepSeek Harness（DSH）14 包插件开发与 QA 工具链的统一插件入口、原生 `SkillProvider`、4 个只读 Agent 工具与轻量统一 CLI。**

在 DSH 中一次安装即可为 Agent 注入全生命周期插件工程指南与只读检查工具——**零重型依赖**、**零原生安装脚本**（不会向 DSH profile 引入 `playwright-core` 或浏览器二进制）。

## 快速上手

### 作为 DSH 插件安装

```bash
dsh plugin add dsh-plugin-toolchain
```

启用后 DSH 自动挂载：
- **内置技能（`dsh-plugin-toolchain`）**：通过原生 `SkillProvider` 注册（`rank: 600`、`source: 'bundled'`，支持模型与用户双侧调用）
- **4 个只读 Agent 工具**：诚实并发安全分级、子进程路径全异步可取消（实时响应 `AbortSignal` + 15s 超时预算）、严格满足 DSH `output.schema` 契约

兼容 DSH `0.2.x` 与 `0.3.x`（`engines.dsh: >=0.2.2-rc.5`）：顶层零强制依赖（`inject = []`），在 `apply()` 内通过独立 `ctx.inject` 按需挂载 `skills` 与 `tools`，无论运行环境仅有 `skills`、仅有 `tools`、两者都在还是两者皆无，都能干净加载与卸载。

### 跨 Agent 安装技能

```bash
npx skills add metal-huang/dsh-plugin-toolchain
```

也可以将内置 `SKILL.md` 导出到任意本地技能目录：

```bash
npx dsh-plugin-toolchain install-skill --dir ~/.agents/skills
```

## 内置 4 个只读 Agent 工具

全部 4 个工具绝不创建、修改或删除用户文件，不在 Agent 工具执行期创建临时目录；未传 `dir` 时仅从当前会话 `cwd` 解析（若两者皆无则明确报错，绝不静默回退到宿主 `process.cwd()`），并在结果中回传 `resolvedDir`：

| 工具名 | 底层包 | 并发与子进程行为 | 职责 |
|---|---|---|---|
| `dsh_toolchain_diagnose` | `dsh-plugin-diagnose` | 默认（`dump: false` 且未传 `dshCli`）纯文件系统并发安全；传 `dump: true` 或 `dshCli` 时走独占异步可取消 `spawn`（15s 超时），找不到 `dsh` CLI 时显式返回 `dumpStatus: "skipped"`。 | 诊断目标 DSH profile 中插件为何未生效（依赖、符号链接、`dsh.bundle`、`cordis.patch.yml`、client 产物及可选 `--dump-config` 告警）。 |
| `dsh_toolchain_publish_check` | `dsh-plugin-publish-check` | 固定纯文件系统静态只读检查、并发安全；绝不执行 `npm pack` 或生命周期脚本（需试打包演练时由结果引导在终端执行 CLI `--pack`）。 | 静态校验目标插件目录的 npm 发布契约与 DSH bundle 元数据。 |
| `dsh_toolchain_compat` | `dsh-plugin-compat` | `mode: "manifest"`（默认）纯文件系统并发安全；`mode: "runtime"` 走独占异步可取消 `dsh --version` + `--help` 探测（15s 超时、零临时目录）。 | 校验插件 DSH 兼容 manifest，或探测已安装 DSH CLI 版本与能力标志。 |
| `dsh_toolchain_preflight` | `dsh-plugin-gate-kit` | 纯文件系统静态只读、并发安全；目标目录无 `node_modules` 时显式返回 `status: "skipped_no_node_modules"`（`checked: false`）。 | 检测目标目录 `node_modules` 是否存在跨 OS 原生可选依赖污染（如 Windows 下混入 Linux 原生包）。 |

## 统一 CLI

```bash
npx dsh-plugin-toolchain list
npx dsh-plugin-toolchain preflight --dir .
npx dsh-plugin-toolchain compat --mode manifest --dir .
npx dsh-plugin-toolchain compat --mode runtime --dsh "$DSH_CLI"
npx dsh-plugin-toolchain compat --mode fingerprint --dsh "$DSH_CLI"
npx dsh-plugin-toolchain diagnose --profile-dir <profileDir> --plugin <pkg> --dump
npx dsh-plugin-toolchain publish-check --dir . --pack
npx dsh-plugin-toolchain repro --plugin . --profile-dir <profileDir> --out .
npx dsh-plugin-toolchain print-skill
npx dsh-plugin-toolchain install-skill --dir ~/.agents/skills
```

为 `list`、`diagnose`、`publish-check`、`compat`、`preflight`、`repro`、`install-skill` 加上 `--json` 可输出结构化 JSON。

## 14 包工具链矩阵

### 统一入口与随包内置的纯 JS 轻量子包（随 `dsh-plugin-toolchain` 一并安装）

| 包名 | 职责 |
|---|---|
| **`dsh-plugin-toolchain`** | 统一 DSH 插件入口（原生 `SkillProvider` + 4 个只读 Agent 工具 + 统一 CLI）。 |
| `dsh-plugin-compat` | DSH 版本探测、能力指纹与可复用的 profile/插件文件检查。 |
| `dsh-plugin-diagnose` | Profile 与插件接线诊断 + 官方 `--dump-config` 告警提取。 |
| `dsh-plugin-publish-check` | npm 发布契约、DSH bundle 清单与真实 tarball 完整性检查。 |
| `dsh-plugin-gate-kit` | 跨 OS 原生 `node_modules` 预检与 `gate/preflight.mjs` 模板生成。 |
| `dsh-plugin-repro` | 脱敏 bug 复现包收集器。 |

### 重型 / 浏览器 / 开发阶段工具包（通过 `npx` 或 `devDependencies` 按需调用）

| 包名 | 调用方式 | 职责 |
|---|---|---|
| `dsh-plugin-e2e` | `npx dsh-plugin-e2e run` | 隔离 DSH E2E 运行器（`browser`/`http`/`stdio`/`desktop`）+ mock LLM + Playwright。 |
| `dsh-isolated-env` | `npm i -D dsh-isolated-env` | 编程式临时隔离 `DSH_HOME` 实例管理、全局并发闸门与安全清理。 |
| `dsh-llm-mock` | `npm i -D dsh-llm-mock` | 可脚本化 OpenAI 兼容 mock 模型服务（`success`/`stall`/`tool_call`）。 |
| `dsh-plugin-ui-actions` | `npm i -D dsh-plugin-ui-actions` | DSH Web UI 的 Playwright 动作库、几何测量、金标准像素与 aria 快照。 |
| `dsh-session-assert` | `npm i -D dsh-session-assert` | 多帧 zstd 会话日志解码与轮次/正文断言（需 `Node >= 22.15.0`）。 |
| `dsh-plugin-scaffold-kit` | `npx dsh-plugin-scaffold-kit init` | 生成新 DSH UI 插件仓库骨架（bundle 清单、patch、build、E2E、preflight）。 |
| `dsh-plugin-testkit` | `npm i -D dsh-plugin-testkit` | 无浏览器客户端半侧单测沙箱（假 `__ModuleLoader__` + React 桩）。 |
| `dsh-plugin-bench` | `npx dsh-plugin-bench run` | 每轮延迟基准测试（`min`/`mean`/`p50`/`p95`/`max`）与基线对比。 |

## 安全说明

- 禁止将自动化测试或探针指向用户真实 `~/.dsh`，始终使用 `dsh-isolated-env` / `dsh-plugin-e2e` 分配的临时隔离目录。
- 禁止在外部脚本中手写删除命令（禁止 `Remove-Item`、`rm -rf`）或 PowerShell `$home = ...` 变量赋值，临时目录清理一律交给 `safeRemoveHome`。
- `repro` 脱敏属启发式策略，公开贴到 issue 前请人工复核生成文件。

## 许可证

MIT
