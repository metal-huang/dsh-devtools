# Changelog

## 0.1.1

### Patch Changes

- f40a972: 修复对抗审查发现：e2e 恢复 `private` 与兼容 subpath 导出（`./instance` 转发 dsh-isolated-env、`./skill` 文件导出）；doctor 声明 `dsh-plugin-compat` 运行时依赖并按包名导入；release 校验子命令（未知命令退出 2）；lockfile 去除 npmmirror resolved URL。
- 2b928ce: 发布准备（审计第 1/3 项，用户选 A 全公开）：13 个包 `private:false` + 补 `repository`（github.com/metal-huang/dsh-devtools，directory=packages/<name>）+ `publishConfig.access=public`。**仅元数据准备，未执行 npm publish。**
- a79b508: 发布前元数据修正（外部审计 1–5 中可立即修项）：内部依赖由 `*` 改为 `^0.1.0`（npm 不会把 `*` 改写成实际版本；发布时必须确切范围）；移除 dsh-plugin-e2e 的 `exports["./skill"]`（.md 无法作为模块子路径 import，技能仍随包发布并经 `print-skill` 读取）；删除误放在仓库根、会在每次 push/PR 变红的 `.github/workflows/e2e.yml`（消费者 CI 模板保留在 `docs/test/ci/`）。
- e29156c: 第二轮对抗审查修复：doctor 补 README 与 repository；e2e 的 TS `Lane` 补 `desktop`；release 识别 repository 占位符；compat 参数校验（未知参数退出 2、支持 --help）；各包补包内 LICENSE。
- 1bdfcd8: ui-kit 抽取收尾（审查 B 的 P2 清理）：e2e 移除迁移后冗余的 pngjs/pixelmatch 依赖（仅 ui-kit 用），ui-kit 删除未被调用的 sha256 死代码与 createHash import。
- 4a4e257: 抽离 dsh-plugin-ui-actions（DSH UI 自动化动作库，从 dsh-plugin-e2e/src/browser.mjs 移出）；e2e/browser 改为转发 dsh-plugin-ui-actions（向后兼容），e2e 增加依赖。
- Updated dependencies [2b928ce]
- Updated dependencies [e29156c]
- Updated dependencies [1bdfcd8]
- Updated dependencies [4a4e257]
  - dsh-isolated-env@0.1.1
  - dsh-llm-mock@0.1.1
  - dsh-plugin-ui-actions@0.1.1

All notable changes to this project are documented here. Format: Keep a Changelog; versioning: SemVer.

## [0.1.0]

### Added
- Plugin-agnostic DSH plugin E2E runner `dsh-plugin-e2e` with three lanes (`browser` / `http` / `stdio`).
- Isolated `dsh web` instance orchestration: temp `DSH_HOME`, shipped `web` profile, plugin junction wiring, mock provider, workspace seeding, token URL capture.
- Self-contained scriptable OpenAI-compatible mock server (`success` / `stall` / `tool_call`).
- Perception: `events.json`, per-step screenshots, Playwright `trace.zip`, `summary.json`.
- Browser helpers (`enableSetting` / `mockPost` / `typeDraft` / `clickAttr` / `click` / `waitFor` / `smoke` / `rects` / `shot` / `golden` / `aria`) and pixel/aria golden asserts.
- CLI subcommands: `run` / `init` / `print-skill` / `install-skill` / `mock-server` / `install-browser`.
- Bundled `skill/SKILL.md` for consumer onboarding; TypeScript types for spec contexts.
- `--json` machine-readable result; `trace: on-failure` default; `failOnPageError` option; `--keep-on-failure` reports instance URL in summary.

### Notes
- Electron desktop (`_electron`) lane is a documented roadmap item (template only).
- Requires a DSH runtime (`dsh` CLI) and a browser; Linux also needs chromium system libs + `fonts-noto-cjk` (for CJK screenshots).
