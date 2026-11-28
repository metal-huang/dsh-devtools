# AGENTS.md

本仓库（`dsh-devtools`）是 DSH 插件开发/QA 工具箱的 monorepo。以下是所有 agent 与人类的硬规则。

## 结构
- `packages/*`：13 个包（isolated-env / llm-mock / e2e / compat / diagnose / publish-check / gate-kit / scaffold-kit / testkit / bench / repro / ui-actions / session-assert）。
- 核心簇分两个 changesets `fixed` 组（各组内同步版本）：**实例/E2E 栈** = `dsh-isolated-env`、`dsh-llm-mock`、`dsh-plugin-e2e`、`dsh-plugin-ui-actions`；**兼容/诊断栈** = `dsh-plugin-compat`、`dsh-plugin-diagnose`。其余各自独立 semver。
- `gate/`：本仓库自己的门禁脚本与基线。`docs/`：规范与说明（`docs/prd`、`docs/spec` 本地保留、不入库）。

## 不能破的
1. **不手改产物**：`client.js` 之类生成物由脚本生成，不入库。
2. **只 add 自己的文件**：`git add <路径>`，不用 `git add -A`；提交前 `git diff --cached --stat` 逐条核对。
3. **提交前跑 `npm run check`**：lint + 重复代码 + 格式 + 测试全绿再提交。
4. **发布需明确批准**：未经用户明确允许，绝不 `npm publish` / `changeset publish`。

## 门禁（自举：用我们自己的工具管自己）
- `npm run preflight`：跨 OS 原生包自检（防 node_modules 被另一系统污染）。
- `npm run package:check`：发布契约静态门禁（bin shebang、禁止 `./` bin 路径、exports 双解析、repository/OIDC 元数据、双 README 入包）。
- `npm run lint` / `dup:check` / `format:check` / `test` / `smoke:consumer`；`npm run check` 一把跑完。
- 基线与判定：`gate/lint_baseline.json`、`gate/dup_baseline.json`、`gate/format_baseline.json`；收紧仅向下（`npm run ratchet:tighten`）。
- `npm run selfcheck`：用 `dsh-plugin-publish-check` 逐包体检（狗粮）。
- 跨系统纪律：不要在 WSL 里对 `/mnt/c|d` 的本仓库跑 `npm`/`pnpm` 安装；要在 Linux 测就克隆到 `/tmp` 等本机文件系统或容器；平台包错位时在当前系统 `npm ci`。

## 长跑进程注意
- 不要用 `命令 | Select-Object -Last N` 包长跑进程（如 e2e/服务器）：管道要等 stdout 关闭，子进程句柄不关会让 pwsh 永久挂住。把输出重定向到日志文件，结束后再 tail。

## 发布
- 发布顺序**由脚本固定**，不要手工逐个发：`npm run publish:plan`（看顺序/版本，不联网）→ `npm run publish:dry`（逐包 dry-run）→ 经用户明确批准后 `npm run publish:packages`（按 package.json 依赖拓扑序发布；失败即停，已发布的跳过；末尾 `changeset tag`）。
- 前置：`npx changeset version` 已消费 changeset；工作区干净；`npm login`(metal-huang) 或 `NPM_TOKEN`；registry 默认 `registry.npmjs.org`。

## 提交信息
Conventional Commits：`type(scope): desc`（feat/fix/docs/chore/refactor/test/ci/build/style/revert/perf）。一次提交表达一件事；body 写"为什么"。
