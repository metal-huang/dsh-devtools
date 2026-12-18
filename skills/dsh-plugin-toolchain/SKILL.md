---
name: dsh-plugin-toolchain
description: DeepSeek Harness (DSH) plugin full-lifecycle engineering and pre-install package audit guide. Use when auditing npm plugins before installation, bootstrapping minimal/e2e test workspaces, diagnosing, benchmarking, checking compatibility, or shipping DSH plugins across the 4-layer 14-package dsh-plugin-toolchain ecosystem.
---

# DSH Plugin Toolchain Guide (`dsh-plugin-toolchain`)

Only remember one entry point: **`dsh-plugin-toolchain`**. Use this guide both when an end user wants to inspect an untrusted third-party DSH plugin before installing it, and when a plugin author develops, tests, benchmarks, diagnoses, or releases a plugin.

## Four-Layer Architecture & Three Installation Tiers

| Layer | Role | Packages |
|---|---|---|
| **L0 Unified Host Entry** | Ultra-light pure-JS plugin mounted in DSH (native `SkillProvider` + 5 read-only tools + CLI, zero browser/native deps) | `dsh-plugin-toolchain` |
| **L1 Static & Security Checks** | Zero-execution offline package audit, publish contract checks, DSH compat checks, profile diagnostics, cross-OS preflight, redacted repro | `dsh-plugin-publish-check`, `dsh-plugin-compat`, `dsh-plugin-diagnose`, `dsh-plugin-gate-kit`, `dsh-plugin-repro` |
| **L2 State Isolation & Mock** | Software state isolation (`DSH_HOME`/ports/profiles), scriptable mock LLM, browserless client testkit, zstd log assertions, scaffolding | `dsh-isolated-env`, `dsh-llm-mock`, `dsh-plugin-testkit`, `dsh-session-assert`, `dsh-plugin-scaffold-kit` |
| **L3 Browser E2E & Benchmarking** | Playwright browser/HTTP/stdio/desktop E2E runner, DSH web UI helpers, paired interleaved A/B latency benchmarks | `dsh-plugin-e2e`, `dsh-plugin-ui-actions`, `dsh-plugin-bench` |

Three installation tiers:
- **`host`** (in DSH profile): `dsh plugin add dsh-plugin-toolchain` (L0 + L1 pure JS only, zero browser or native build dependencies).
- **`minimal`** (in plugin repo, pure Node, zero browser deps): `npx dsh-plugin-toolchain init --dir . --profile minimal`.
- **`e2e`** (in plugin repo, adds Playwright E2E + paired A/B bench on top of `minimal`): `npx dsh-plugin-toolchain init --dir . --profile e2e`.

## Isolation Boundary & Safety Red Lines

1. **Distinguish software state isolation from OS/hardware isolation**:
   - `dsh-isolated-env` (L2) provides **software state isolation** only: separate temporary `DSH_HOME`, profile config, workspace data, and loopback ports so automated runs do not overwrite the user's real `~/.dsh`. It is **not** an OS security sandbox (host code inside a plugin still runs with the user's OS privileges).
   - When executing untrusted plugin code, auditing hostile install scripts dynamically, or running destructive tests, use **OS/hardware isolation** (e.g., Windows Sandbox or a disposable cloud VM) in addition to running `dsh_toolchain_audit_package` offline first.
2. **Never target the user's real `~/.dsh`** for automated probes or E2E runs.
3. **Never launch Electron Desktop** unless the user explicitly asks for desktop-lane verification.
4. **Never hand-write shell deletion commands** (do not run `Remove-Item`, `rm -rf`, or `rmdir /s` against test homes) and **never assign `$home = ...` in PowerShell** (case-insensitive collision with built-in read-only `$HOME`). Delegate temp-home cleanup to `safeRemoveHome` in `dsh-isolated-env`.
5. **Never publish packages without explicit user approval**: run static checks and `npx dsh-plugin-toolchain publish-check --dir <dir> --pack` plus `npm publish --dry-run` first.

## Five Built-In Read-Only Agent Tools

All five tools are strictly read-only (never modify user files, never execute plugin or npm install scripts):

| Situation | Built-in Tool | Concurrency & Scope | Key Inputs |
|---|---|---|---|
| Pre-install safety check of an npm plugin OR pre-publish security & binary audit of a local plugin directory | `dsh_toolchain_audit_package` | Always parallel-safe; zero-execution tarball extraction or local static scan (magic bytes, disguised binaries, scripts, wasm, `node_modules`, optional static `depsTree` transitive install-script scan returning `complete`/`errorCount`/`truncated` — incomplete scans mark `ok: false`; `https://` or loopback `http://` registries only) | `packageSpec` XOR `dir`, `depsTree`, `registry`, `timeoutMs` (1000..60000) |
| Plugin installed in a profile but not taking effect | `dsh_toolchain_diagnose` | Parallel-safe when `dump: false` and no `dshCli`; exclusive async cancellable `dsh --dump-config` (15s shared deadline) otherwise | `profileDir` (required), `plugin`, `dshCli`, `dump` |
| Static npm publish, DSH bundle contract, and security summary check | `dsh_toolchain_publish_check` | Pure FS static read-only, parallel-safe (never executes `npm pack` lifecycle scripts; run CLI `--pack` in a terminal for tarball dry-run) | `dir` (optional; falls back to session `cwd`) |
| Validating a plugin's DSH manifest or probing DSH CLI version & flags | `dsh_toolchain_compat` | `mode: "manifest"` (default): pure FS parallel-safe; `mode: "runtime"`: exclusive async cancellable probe (15s shared deadline, zero temp dirs) | `mode` (`manifest` \| `runtime`), `dir`, `dshCli` |
| Catching cross-OS native `node_modules` contamination | `dsh_toolchain_preflight` | Pure FS parallel-safe; returns `status: "skipped_no_node_modules"` (`checked: false`) when `node_modules` is absent | `dir` (optional; falls back to session `cwd`) |

Path resolution rule: explicit paths must be non-empty; relative paths require a full absolute session `cwd` (drive-relative `D:sub` and root-relative `/foo` without drive letter are rejected on Windows); omitting `dir` uses the session `cwd` and fails loudly when unavailable.

## Terminal / Workspace Workflows (CLI & On-Demand `npx`)

Workspace scaffolding, file generation (`init`), browser E2E, and benchmarking intentionally stay on the CLI / `npx` path (never silent write-capable Agent tools):

- **Pre-install package audit (terminal)**: `npx dsh-plugin-toolchain audit <npm-spec> --deps-tree` (or `--dir .`)
- **Inspect 4-layer matrix & 3 tiers**: `npx dsh-plugin-toolchain matrix` / `npx dsh-plugin-toolchain tiers`
- **Bootstrap plugin repo (`minimal` or `e2e`, non-destructive)**: `npx dsh-plugin-toolchain init --dir . --profile minimal --dry-run` then remove `--dry-run` (or `--profile e2e` to add `dsh-plugin-e2e`, `dsh-plugin-ui-actions`, `dsh-plugin-bench`, `playwright-core`, `dsh-e2e.config.mjs`, and a runnable `e2e/smoke.spec.mjs` without overwriting existing files; default `bench` script runs `dsh-plugin-bench run --config ./dsh-e2e.config.mjs --runs 5`)
- **Full tarball dry-run**: `npx dsh-plugin-toolchain publish-check --dir . --pack`
- **Diagnose profile with `--dump`**: `npx dsh-plugin-toolchain diagnose --profile-dir <profileDir> --plugin <pkg> --dump`
- **Compatibility & fingerprint**: `npx dsh-plugin-toolchain compat --mode manifest --dir .` / `--mode runtime` / `--mode fingerprint`
- **Cross-OS native preflight**: `npx dsh-plugin-toolchain preflight --dir .`
- **Paired interleaved A/B benchmark (pass `--baseline` when using `--interleaved`)**: `npx dsh-plugin-bench run --config ./dsh-e2e.config.mjs --baseline <baseline.config.mjs> --runs 5 --interleaved`
- **Collect redacted repro bundle**: `npx dsh-plugin-toolchain repro --plugin . --profile-dir <profileDir> --out .`
- **Export or install this skill**: `npx dsh-plugin-toolchain skill print` / `npx dsh-plugin-toolchain skill install --dir ~/.agents/skills`

## Recommended Engineering Loop

1. **Before Installing Any Third-Party Plugin**: Call `dsh_toolchain_audit_package` with `packageSpec` and `depsTree: true`. Inspect `risk`, `nativeBinaries`, `disguisedBinaries`, `installScripts`, and `transitiveInstallScripts` before running `dsh plugin add`.
2. **Bootstrap Your Plugin Repo**: Run `npx dsh-plugin-toolchain init --dir . --profile minimal` (pure Node) or `--profile e2e` (with Playwright + bench), then `pnpm install`.
3. **Preflight & Manifest**: Call `dsh_toolchain_preflight` and `dsh_toolchain_compat` (`mode: "manifest"`).
4. **Unit & Isolated E2E**: Run `dsh-plugin-testkit` unit tests and `pnpm run test:e2e` (software-isolated temp `DSH_HOME`).
5. **Paired A/B Benchmark**: Run `pnpm run bench` for single-config latency, or `npx dsh-plugin-bench run --config ./dsh-e2e.config.mjs --baseline <baseline.config.mjs> --runs 5 --interleaved` to eliminate sequential drift when comparing with-plugin vs. baseline latency.
6. **Diagnose Inactive Plugins**: Call `dsh_toolchain_diagnose` with `profileDir`, `plugin`, and `dump: true`.
7. **Pre-Publish Gate**: Call `dsh_toolchain_publish_check` and `dsh_toolchain_audit_package` (`dir`), then run `npx dsh-plugin-toolchain publish-check --dir . --pack` in a terminal.
