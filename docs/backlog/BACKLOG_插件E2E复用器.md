# BACKLOG · DSH 插件 E2E 复用器（dsh-plugin-e2e）

> 仅列未完成/待评估；完成请移出并更新 `docs/test/E2E.md` / CHANGELOG。

## 待办
- [ ] **Electron 桌面车道（windows `_electron`）**：`src` 无 electron 驱动，`docs/test/ci/e2e-desktop.yml` 仅占位。云端 Windows 唯一现实路径（参考 MOLIO：windows-2022 + `_electron.launch` 打包版 + 每 spec 独占 profile）。需新增 src 驱动 + `lane:'desktop'`。
- [ ] **CI 落地到 GitHub**：当前 `.github/workflows/e2e.yml` 单一；消费者仓库尚无各自 workflow；ubuntu 车道仅 WSL 本地验证、未在 GitHub ubuntu 实跑。待定：devtools 引擎自测 CI 与消费者 CI 分离。
- [ ] **发布 npm**：包 `private:true`，仅本地 `link:`；要 CI 能装需可安装来源（npm/私有 registry 或 CI checkout devtools）。发布需用户明确指令。
- [ ] **文档更正**：`docs/test/E2E.md` §九 写“仍未完成：stdio agent-loop 通道”，但 `src/stdio.mjs` + `lane:'stdio'` 已实现 → 更正为“仅 electron 未实现”。
- [ ] （设计/暂缓）**无密钥 replay**：评估 `installLlmReplay` 黑盒可用性；当前用自带 mock，无需真实 key。

## 点子 / 待评估
- [ ] 消费者“引包即用”成本：包内已有随包 skill（`print-skill`/`install-skill`），确认各插件仓库接入步骤。
- [ ] 结果指标：E2E/门禁是否引入 revert 率等下游指标（待评估）。
