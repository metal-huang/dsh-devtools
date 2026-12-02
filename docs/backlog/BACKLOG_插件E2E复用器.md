# BACKLOG · DSH 插件 E2E 复用器（dsh-plugin-e2e）

> 仅列未完成/待评估；完成请移出并更新 `docs/test/E2E.md` / CHANGELOG。

## 待办
- [ ] **真实 DSH stdio 车道端到端复验**：2026-11-26 之后 stdio 实现大改（lifecycle 清理账本 / abortState / ensureSdkProfile），现有 141 条单测全部基于 fake dsh shim；真机通道（`DSH_CLI` 实装版）自上次「磁盘会话日志应含 turn/end」断言失败后未再跑通。需按 `docs/test/E2E.md` 流程用 `e2e.stdio.config.mjs` 重跑确认（严禁在终端手写脚本执行，统一走 `npm run e2e:smoke` 等受控入口）。
- [ ] **删除 stdio 车道死变量 `DEEPSEEK_API_KEY`**（`packages/dsh-plugin-e2e/src/stdio.mjs` 约 L319）：值为 DSH secrets 占位符且无任何消费者——模型走自带 mock（`MOCK_KEY: 'dummy'` + `apiKeyEnv`）。风险：在某些能渲染 secrets 的执行通道里，该占位符会把真实 key 注入子进程环境（泄漏面）。已实测该行随 0.2.12 tarball 发布（值为占位符原文，未泄漏真实 key）。删除时连带核对 `baseEnv` 其余注入项。
- [ ] **仓库杂项清理（待用户确认后执行）**：`dsh-devtools/.agents/`（33 个 tmp-*.log/diff 临时日志，共约 272 KB；worktrees/ 子目录是本会话 runtime-safety-review worktree，先确认其分支已合入 master 再删）与嵌套 `dsh-devtools/`（完整嵌套 clone，含独立 .git，停在 565a909，内容已全部包含于远端 master，确认冗余后可删）；均为未跟踪目录；先逐个核对内容确认无用，再按安全流程清理，不得顺手 `git clean`。
- [ ] **WSL 全局 dsh 过旧且 e2e 克隆无版本保障**：WSL 全局 dsh 为 0.2.1-rc.2（旧版有插件 bundle 重复注册 bug，会导致 e2e 输入框 30 秒超时假失败）；本地新克隆跑 e2e 时若不钉版本会回退到全局旧版。2026-11-30 已实测复现并定位；建议 e2e-selfcheck/文档在 Linux 环境增加「DSH_CLI 未钉版本时给出警告或直接校验版本」的护栏（CI 已钉 0.2.2-rc.5 不受影响）。
- [ ] **DSH 新版 canary 监控未落地**：SPEC §4.3 第 3 件（定时 `npm view @deepseek-ai/dsh version` → 自动跑 check + 自测 → 更新 dshTestedOn）尚无对应 workflow；当前 `.github/workflows/` 只有 ci.yml（push/PR 触发）与 release.yml。dshTestedOn 仍为 `0.2.2-rc.5, 0.2.3-alpha.2`，若 DSH 已发新版则验证声明过期。
- [x] **Electron 桌面车道（windows `_electron`）**：已实现 `runDesktopLane`（`cli.mjs`）+ `lane:'desktop'`；`docs/test/ci/e2e-desktop.yml` 模板就绪。需 `desktopExe`/`DSH_DESKTOP_EXE` + 装好插件的隔离 home。
- [x] **CI 落地**：`dsh-devtools` 根已有 `.github/workflows/ci.yml`（check + selfcheck + 自举 e2e，Linux 用 runner 预装 Chrome + 钉版本 DSH）；消费者模板在 `docs/test/ci/`。2026-11-30 PR #4 CI 全绿实测。
- [x] **发布 npm（0.2.12 已发布）**：2026-11-30 经 PR #4（runtime-safety-review）+ changesets 机器人 PR #5 走 Trusted Publishing（OIDC）发布；`dsh-isolated-env` / `dsh-llm-mock` / `dsh-plugin-e2e` / `dsh-plugin-ui-actions` = 0.2.12，npm registry 实查确认。早期 0.1.1 未发布的状态已终结。
- [x] **文档更正**：`docs/test/E2E.md` §九 已对齐——stdio 通道与 electron 桌面驱动均已实现。
- [ ] （设计/暂缓）**无密钥 replay**：评估 `installLlmReplay` 黑盒可用性；当前用自带 mock，无需真实 key。

## 点子 / 待评估
- [ ] 消费者“引包即用”成本：包内已有随包 skill（`print-skill`/`install-skill`），确认各插件仓库接入步骤。
- [ ] 结果指标：E2E/门禁是否引入 revert 率等下游指标（待评估）。
