# Changelog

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
