# AGENTS.md

本仓库（`dsh-plugin-toolchain`）是 DSH 插件开发/QA 工具链的 monorepo。以下是所有 agent 与人类的硬规则。

## 工具链自举 E2E（不是本仓库产品自测）——硬规则
- **先分清边界**：`e2e:smoke` 用本仓库 `scaffold-kit` 临时生成一个插件，再用 `isolated-env` / `llm-mock` / `dsh-plugin-e2e` 跑真实 DSH 与浏览器。它验证的是 **E2E 工具链闭环**；被测插件不是本仓库任何发布包，**不代表本仓库产品功能已有 E2E 覆盖**。
- 只跑 `pnpm run e2e:smoke`（scaffold→build→e2e 闭环，全程安全路径、自动建/清临时目录）。
- **禁止**自己拼 PowerShell / 批处理，**禁止**设 `DSH_E2E_HOME`，**禁止**手写任何 `Remove-Item` 或其它删除。
- `e2e:smoke` 覆盖不到的场景，改脚本本身去补，不许临场手搓。

## 结构
- `packages/*`：13 个包（isolated-env / llm-mock / e2e / compat / diagnose / publish-check / gate-kit / scaffold-kit / testkit / bench / repro / ui-actions / session-assert）。
- 核心簇分两个 changesets `fixed` 组（各组内同步版本）：**实例/E2E 栈** = `dsh-isolated-env`、`dsh-llm-mock`、`dsh-plugin-e2e`、`dsh-plugin-ui-actions`；**兼容/诊断栈** = `dsh-plugin-compat`、`dsh-plugin-diagnose`。其余各自独立 semver。
- `gate/`：本仓库自己的门禁脚本与基线。`docs/`：规范与说明（`docs/prd`、`docs/spec` 本地保留、不入库）。

## 不能破的
1. **不手改产物**：`client.js` 之类生成物由脚本生成，不入库。
2. **只 add 自己的文件**：`git add <路径>`，不用 `git add -A`；提交前 `git diff --cached --stat` 逐条核对。
3. **提交前跑 `pnpm run check`**：lint + 重复代码 + 格式 + 测试全绿再提交。
4. **发布需明确批准**：未经用户明确允许，绝不 `npm publish` / `changeset publish`。

## 门禁（自举：用我们自己的工具管自己）
- `pnpm run preflight`：跨 OS 原生包自检（防 node_modules 被另一系统污染）。
- `pnpm run package:check`：发布契约静态门禁（bin shebang、禁止 `./` bin 路径、exports 双解析、repository/OIDC 元数据、双 README 入包）。
- `pnpm run lint` / `dup:check` / `format:check` / `test` / `smoke:consumer`；`pnpm run check` 一把跑完（含下方 `selfcheck`）。
- 基线与判定：`gate/lint_baseline.json`、`gate/dup_baseline.json`、`gate/format_baseline.json`；收紧仅向下（`pnpm run ratchet:tighten`）。
- `pnpm run selfcheck`：用 `dsh-plugin-publish-check` 逐包体检（狗粮）。
- `pnpm run e2e:smoke`：一键 e2e 冒烟（scaffold→build→e2e 闭环）。全程安全路径：不设 home、临时目录自动建/自动清；禁止手写 home 变量或 `Remove-Item`（会被 `script:safety` 拦截）。
- 跨系统纪律：不要在 WSL 里对 `/mnt/c|d` 的本仓库跑 `npm`/`pnpm` 安装；要在 Linux 测就克隆到 `/tmp` 等本机文件系统或容器；平台包错位时在当前系统 `pnpm install --frozen-lockfile`。

## 长跑进程与 PowerShell 安全红线
- **严禁在 PowerShell 中使用 `$home` 作为变量名**：PowerShell 大小写不敏感，`$HOME` 是系统内置只读自动变量，`$home = ...` 会静默失败并指向真实用户目录！临时隔离目录变量必须用 `$e2eHome` / `$tmpHome` 等无冲突名称。
- **严禁在外部脚本手写 `Remove-Item -Recurse -Force` 清理 `DSH_E2E_HOME`**：删目录一律交给库内 `safeRemoveHome`——它先做位置断言（只删系统临时目录下、且带本库前缀的目录）+ 列出目录内容，再删；删不掉打 `[cleanup][FAILED]` 大声报错、绝不静默续跑。`browser`/`http` 走 `startInstance` 自建 home 的清理、`stdio` 走 `cleanupOwnHome`；调用方显式指定的 home 会先校验并登记，本库 sweep 跳过它。
- **dry-run 验证**：设 `DSH_E2E_DRY_RUN=1` 后，本库支持的 home 清理入口只报告计划、不执行删除；`sweep()` 把计划放进 `wouldRemove`，`removed` 与 `freedBytes` 只统计真实结果，compat 探针也会明确报告保留路径。
- **静态门禁**：`pnpm run script:safety` 扫描文档/技能/示例，禁止出现 `Remove-Item` / `rm -rf` / `$home=`，命中直接报错。
- 不要用 `命令 | Select-Object -Last N` 包长跑进程（如 e2e/服务器）：管道要等 stdout 关闭，子进程句柄不关会让 pwsh 永久挂住。把输出重定向到日志文件，结束后再 tail。

## 发布
- 发布顺序**由脚本固定**，不要手工逐个发：`pnpm run publish:plan`（看顺序/版本，不联网）→ `pnpm run publish:dry`（逐包 dry-run）→ 经用户明确批准后 `pnpm run publish:packages`（按 package.json 依赖拓扑序发布；失败即停，已发布的跳过；末尾 `changeset tag`）。
- 前置：`pnpm exec changeset version` 已消费 changeset；工作区干净；`npm login`(metal-huang) 或 `NPM_TOKEN`；registry 默认 `registry.npmjs.org`。

## 提交信息
Conventional Commits：`type(scope): desc`（feat/fix/docs/chore/refactor/test/ci/build/style/revert/perf）。一次提交表达一件事；body 写"为什么"。
