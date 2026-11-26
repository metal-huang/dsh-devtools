# BACKLOG · DSH 插件 E2E 复用器（dsh-plugin-e2e）

> 仅列未完成/待评估；完成请移出并更新 `docs/test/E2E.md` / CHANGELOG。

## 待办
- [x] **Electron 桌面车道（windows `_electron`）**：已实现 `runDesktopLane`（`cli.mjs`）+ `lane:'desktop'`；`docs/test/ci/e2e-desktop.yml` 模板就绪。需 `desktopExe`/`DSH_DESKTOP_EXE` + 装好插件的隔离 home。
- [x] **CI 落地**：`dsh-devtools` 根已有 `.github/workflows/ci.yml`（check + selfcheck + 自举 e2e）；消费者模板在 `docs/test/ci/`。
- [x] **发布 npm（准备就绪，未 publish）**：13 包已 `private:false`、`publishConfig.registry=npmjs`、版本 0.1.1；publish 需用户明确批准 + npm login。
- [x] **文档更正**：`docs/test/E2E.md` §九 已更正为“已完成 stdio 通道；仅 electron 未实现”。
- [ ] （设计/暂缓）**无密钥 replay**：评估 `installLlmReplay` 黑盒可用性；当前用自带 mock，无需真实 key。

## 点子 / 待评估
- [ ] 消费者“引包即用”成本：包内已有随包 skill（`print-skill`/`install-skill`），确认各插件仓库接入步骤。
- [ ] 结果指标：E2E/门禁是否引入 revert 率等下游指标（待评估）。
