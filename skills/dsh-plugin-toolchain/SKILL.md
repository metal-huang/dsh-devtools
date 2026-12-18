---
name: dsh-plugin-toolchain
description: DeepSeek Harness (DSH) plugin full-lifecycle engineering guide. Use when developing, diagnosing, testing, benchmarking, checking compatibility, or shipping DSH plugins with the 14-package dsh-plugin-toolchain ecosystem.
---

# DSH Plugin Toolchain Guide (`dsh-plugin-toolchain`)

Use this workflow whenever you build, debug, verify, benchmark, or release a DeepSeek Harness (DSH) plugin.

## Safety Red Lines (Non-Negotiable)

1. **Never target the user's real `~/.dsh`** when running automated tests, probes, or isolated instances. Always let `dsh-isolated-env` / `dsh-plugin-e2e` allocate a temp `DSH_HOME` under the OS temp directory.
2. **Never launch Electron Desktop** unless the user explicitly asks for desktop-lane verification. Prefer headless `dsh web` / `dsh --dump-config` / Playwright browser lanes.
3. **Never hand-write shell deletion commands** (do not run `Remove-Item`, `rm -rf`, or `rmdir /s` against test homes) and **never assign `$home = ...` in PowerShell** (case-insensitive collision with built-in read-only `$HOME`). Delegate temp-home cleanup to `safeRemoveHome` inside `dsh-isolated-env`.
4. **Never leak secrets**: `dsh-plugin-repro` performs heuristic redaction, but always review generated repro bundles before posting to public issues.
5. **Never publish packages without explicit user approval**: run `dsh_toolchain_publish_check` for fast static validation, then run `npx dsh-plugin-toolchain publish-check --dir <dir> --pack` and `npm publish --dry-run` in a terminal before asking for release approval.

## Decision Matrix: Built-In Tools vs. On-Demand CLI / `npx`

### 1. Read-Only Agent Tools (Use Directly Inside DSH)

These four tools are bundled inside `dsh-plugin-toolchain` and never modify user files or create temporary directories:

| Situation | Built-in Tool | Concurrency & Scope | Key Inputs |
|---|---|---|---|
| Plugin installed in a profile but not showing up or not taking effect | `dsh_toolchain_diagnose` | Pure FS parallel-safe when `dump: false` (default); exclusive async cancellable subprocess (15s timeout) when `dump: true` or `dshCli` is passed | `profileDir` (required), `plugin`, `dshCli`, `dump` |
| Checking npm publish metadata, bin shebangs, exports, `files`, `dsh.bundle`, `cordis.patch.yml`, and client bundle | `dsh_toolchain_publish_check` | Pure FS static read-only, parallel-safe (never runs `npm pack` or lifecycle scripts; use CLI `--pack` in a terminal for tarball dry-run) | `dir` (optional; falls back to session `cwd`) |
| Validating a plugin's DSH manifest or probing installed DSH CLI version & flags | `dsh_toolchain_compat` | `mode: "manifest"` (default): pure FS parallel-safe; `mode: "runtime"`: exclusive async cancellable `dsh --version` / `--help` probe (15s timeout, zero temp dirs) | `mode` (`manifest` \| `runtime`), `dir`, `dshCli` |
| Catching cross-OS native `node_modules` contamination (e.g., Linux binaries on Windows) | `dsh_toolchain_preflight` | Pure FS parallel-safe; returns `status: "skipped_no_node_modules"` (`checked: false`) when `node_modules` does not exist | `dir` (optional; falls back to session `cwd`) |

Path resolution rule: explicit `dir`/`profileDir` must be non-empty; omitting `dir` uses the active session `cwd` and fails loudly if unavailable (never silently falling back to host `process.cwd()`). All filesystem tools report `resolvedDir`.

### 2. Terminal / Heavy / Browser / Isolated Runtime Tasks (Invoke On Demand via CLI / `npx`)

Heavy packages (`playwright-core`, browser binaries, scaffolding, isolated servers) and subprocess-heavy checks (`npm pack --dry-run`, profile capability fingerprinting) stay outside the pure read-only Agent path so installing the plugin in DSH stays fast and free of install scripts:

| Lifecycle Stage | Command / Package | When to Use |
|---|---|---|
| Full tarball dry-run (`npm pack --dry-run`) | `npx dsh-plugin-toolchain publish-check --dir . --pack` | Verifying all declared `exports`/`bin`/`main`/`types` entries actually land in the npm tarball. |
| Profile capability fingerprint (temp home probe) | `npx dsh-plugin-toolchain compat --mode fingerprint --dsh "$DSH_CLI"` | Capturing config/schema SHA fingerprints across DSH versions. |
| Scaffold a new UI plugin | `npx dsh-plugin-scaffold-kit init --dir ./my-plugin --name dsh-my-plugin` | Starting a new DSH plugin repo with `dsh.bundle`, `cordis.patch.yml`, host/client halves, build script, E2E config, and preflight gate. |
| Fast client unit test (no browser) | `dsh-plugin-testkit` (`npm i -D dsh-plugin-testkit`) | Testing a plugin's web client slot registrations in a Node sandbox (`window.__ModuleLoader__` + React stub). |
| Isolated DSH instance (programmatic) | `dsh-isolated-env` (`npm i -D dsh-isolated-env`) | Starting a throwaway `dsh web` with temp `DSH_HOME`, linked plugin, mock LLM provider, seeded workspace, concurrency slot semaphore, and safe cleanup. |
| Scriptable mock LLM server | `dsh-llm-mock` (`npm i -D dsh-llm-mock`) | Deterministic OpenAI-compatible sequences (`success`, `stall`, `tool_call`) without real API keys. |
| Browser / HTTP / stdio E2E | `npx dsh-plugin-e2e init` then `npx dsh-plugin-e2e run` | End-to-end verification with isolated `dsh web`, mock LLM, Playwright, screenshots, traces, and session assertions. |
| UI helpers & session log assertions | `dsh-plugin-ui-actions` / `dsh-session-assert` | Reusable Playwright actions for DSH web UI and multi-frame zstd session-log assertions (`Node >= 22.15.0`). |
| Per-turn latency benchmark | `npx dsh-plugin-bench run --config e2e.config.mjs --runs 5` | Measuring min/mean/p50/p95/max latency and pass rate against a baseline. |
| Bug-report repro bundle | `npx dsh-plugin-toolchain repro --plugin . --profile-dir <dir>` (or `npx dsh-plugin-repro collect`) | Collecting redacted versions, environment, plugin `package.json`, profile checks, and optional E2E logs. |

## Recommended Plugin Engineering Loop

1. **Preflight & Manifest**: Run `dsh_toolchain_preflight` (confirm `checked: true` once dependencies are installed) and `dsh_toolchain_compat` (`mode: "manifest"`) to verify `node_modules` OS parity and `dsh.bundle` / `cordis.patch.yml` / `engines.dsh`.
2. **Unit & Client Sandbox**: Run fast `node --test` unit tests (and `dsh-plugin-testkit` for UI plugins).
3. **Isolated E2E**: Run `npx dsh-plugin-e2e run` (or `dsh-isolated-env` smoke) against an isolated temp `DSH_HOME`; verify `--dump-config` reports zero patch/config errors and UI/tool behavior passes.
4. **Diagnose Failures**: If a plugin is wired into a profile yet inactive, run `dsh_toolchain_diagnose` with `profileDir` and `plugin` (add `dump: true` to inspect async `--dump-config` warnings; if `dsh` is missing, `dumpStatus: "skipped"` explains why).
5. **Benchmark (Optional)**: Run `npx dsh-plugin-bench run` before and after changes when latency matters.
6. **Pre-Publish Gate**: Run `dsh_toolchain_publish_check` for instant static checks, then run `npx dsh-plugin-toolchain publish-check --dir . --pack` in a terminal to verify packed tarball completeness.
7. **Issue Repro**: If filing an upstream or cross-version bug, collect a redacted bundle with `npx dsh-plugin-toolchain repro --plugin . --profile-dir <dir>`.

## Unified CLI Quick Reference

```bash
npx dsh-plugin-toolchain list
npx dsh-plugin-toolchain preflight --dir .
npx dsh-plugin-toolchain compat --mode manifest --dir .
npx dsh-plugin-toolchain compat --mode runtime --dsh "$DSH_CLI"
npx dsh-plugin-toolchain diagnose --profile-dir <profileDir> --plugin <pkg> --dump
npx dsh-plugin-toolchain publish-check --dir . --pack
npx dsh-plugin-toolchain repro --plugin . --profile-dir <profileDir> --out .
npx dsh-plugin-toolchain print-skill
npx dsh-plugin-toolchain install-skill --dir ~/.agents/skills
```
