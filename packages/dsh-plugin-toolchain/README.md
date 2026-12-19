# dsh-plugin-toolchain

English | [简体中文](./README.zh-CN.md)

**Engineering, QA, and pre-install audit workbench for DeepSeek Harness (DSH): native `SkillProvider` aligned with official Create Mode (`dsh-doc`), 7 read-only Agent tools, official Plugins-page `Plugin Tools` UI tab & detail audit card, `create` / `graduate` / `verify` workflows, and unified CLI.**

Designed to complement — never replace — DSH official Create Mode (`dsh-doc` + `cordis_inspect` + `plugin_manager`):
- **Before installing**: zero-execution static security & supply-chain audit of third-party npm packages (`audit` + Plugins-page audit card).
- **After creating**: losslessly `graduate` Create Mode prototypes from `.dsh-created-plugins/<id>` into standalone engineering repos, or `create` new DSH 0.3 repos (`host-tool` / `ui-panel` / `fullstack`).
- **Before publishing**: isolated `verify` (V0 static, V1 unit, V2 one-shot worker load probe), paired A/B benchmarks, and release gates.

Installing it inside DSH adds zero browser binaries, zero Playwright dependencies, and zero install scripts (only 6 pure-JS sibling packages from this repository; `client.js` is < 8 KiB gzipped with zero runtime imports of DSH UI primitives).

## Four-Layer Architecture & Three Installation Tiers

| Layer | Responsibility | Packages |
|---|---|---|
| **L0 Unified Host Entry** | Pure-JS DSH plugin (`SkillProvider`, 7 read-only tools, Plugins-page `Plugin Tools` UI, unified CLI) | `dsh-plugin-toolchain` |
| **L1 Static, Security & Scaffolding** | Zero-execution package audit, publish checks, compat, diagnose, cross-OS preflight, redacted repro, multi-template scaffolding | `dsh-plugin-publish-check`, `dsh-plugin-compat`, `dsh-plugin-diagnose`, `dsh-plugin-gate-kit`, `dsh-plugin-repro`, `dsh-plugin-scaffold-kit` |
| **L2 State Isolation & Mock** | Software state isolation (`DSH_HOME`/ports/profiles), scriptable mock LLM, client unit testkit, zstd log assertions | `dsh-isolated-env`, `dsh-llm-mock`, `dsh-plugin-testkit`, `dsh-session-assert` |
| **L3 Browser E2E & Benchmarking** | Playwright browser/HTTP/stdio/desktop E2E runner, UI action helpers, paired interleaved A/B benchmarks | `dsh-plugin-e2e`, `dsh-plugin-ui-actions`, `dsh-plugin-bench` |

| Tier | Where It Installs | Command | Packages Included |
|---|---|---|---|
| **`host`** | DSH profile (end users & authors) | `dsh plugin add dsh-plugin-toolchain` | `dsh-plugin-toolchain` (bundles L1 pure-JS packages only) |
| **`minimal`** | Plugin repo `devDependencies` (zero browser deps) | `npx dsh-plugin-toolchain init --dir . --profile minimal` | `dsh-plugin-testkit`, `dsh-isolated-env`, `dsh-llm-mock`, `dsh-session-assert`, `dsh-plugin-publish-check`, `dsh-plugin-gate-kit` |
| **`e2e`** | Plugin repo `devDependencies` (extends `minimal`) | `npx dsh-plugin-toolchain init --dir . --profile e2e` | `minimal` + `dsh-plugin-e2e`, `dsh-plugin-ui-actions`, `dsh-plugin-bench`, `playwright-core` (+ minimal `dsh-e2e.config.mjs` and `e2e/smoke.spec.mjs` if missing) |

## Quick Start

### 1. Install in DSH (`host` tier)

```bash
dsh plugin add dsh-plugin-toolchain
```

Compatible with DSH `0.2.x` and `0.3.x` (`engines.dsh: >=0.2.2-rc.5`): top-level `inject` is empty (`[]`) and optional `skills` / `tools` services attach independently via `ctx.inject`.

### 2. Audit a Third-Party Plugin Before Installing (Zero Execution)

```bash
npx dsh-plugin-toolchain audit dsh-ops --deps-tree
```

Or ask the DSH Agent to run `dsh_toolchain_audit_package`. It downloads and extracts the tarball safely in pure Node without running any install scripts, inspecting binary magic bytes (including disguised binaries), script executables, wasm modules, `node_modules` leaks, native dependencies, and recursive transitive install hooks.

### 3. Bootstrap a Plugin Repository (`minimal` or `e2e`)

```bash
npx dsh-plugin-toolchain init --dir . --profile minimal --dry-run
npx dsh-plugin-toolchain init --dir . --profile minimal
pnpm install
```

Switch `--profile minimal` to `--profile e2e` when you want Playwright browser E2E (`dsh-e2e.config.mjs` + `e2e/smoke.spec.mjs`) and benchmarking (default `bench` runs single-config latency; pass `--baseline <baseline.config.mjs> --interleaved` for paired A/B). `init` never overwrites existing dependency versions, scripts, or template files unless `--force` is passed for `package.json` entries (existing `dsh-e2e.config.mjs` and `e2e/smoke.spec.mjs` are always preserved).

### 4. Cross-Agent Skill Installation

```bash
npx skills add metal-huang/dsh-plugin-toolchain
# or copy locally:
npx dsh-plugin-toolchain skill install --dir ~/.agents/skills
```

## Seven Built-In Read-Only Agent Tools

All seven tools never write or delete user files and never execute target package scripts:

| Tool | Concurrency & Subprocess Behavior | Purpose |
|---|---|---|
| `dsh_toolchain_audit_package` | Always parallel-safe; zero-execution tarball extraction or local FS scan; `https://` or loopback `http://` registries only; cooperative `AbortSignal` + timeout (1–60s) | Pre-install security & publish audit for remote npm packages (`packageSpec`) or local plugin directories (`dir`), with optional static transitive `depsTree` scan. |
| `dsh_toolchain_project_plan` | Pure FS read-only, always parallel-safe | Discover `.dsh-created-plugins` Create Mode prototypes or preview `create` / `graduate` / `init` plans without modifying files. |
| `dsh_toolchain_verify_plan` | Pure FS read-only, always parallel-safe | Inspect static, unit, isolated load, and E2E readiness for a plugin repo without executing target code. |
| `dsh_toolchain_diagnose` | Pure FS parallel-safe by default; exclusive async cancellable `spawn` (15s shared deadline) when `dump: true` or `dshCli` is passed; explicit `dumpStatus: "skipped"` when `dsh` is absent | Diagnose why a plugin installed in a DSH profile is not taking effect. |
| `dsh_toolchain_publish_check` | Pure FS static read-only, always parallel-safe; includes offline `security` summary; never executes `npm pack` lifecycle scripts | Static validation of npm publish contracts, DSH bundle metadata, and security risk summary. |
| `dsh_toolchain_compat` | `mode: "manifest"` (default): pure FS parallel-safe; `mode: "runtime"`: exclusive async cancellable probe (15s shared deadline, zero temp dirs) | Validate a plugin's DSH compatibility manifest or probe installed DSH CLI version and flags. |
| `dsh_toolchain_preflight` | Pure FS static read-only, always parallel-safe; explicit `status: "skipped_no_node_modules"` (`checked: false`) when `node_modules` is absent | Detect cross-OS native optional dependencies inside `node_modules`. |

## Unified CLI

```bash
npx dsh-plugin-toolchain create my-plugin --template host-tool --profile minimal  # create new DSH 0.3 repo (host-tool|ui-panel|fullstack)
npx dsh-plugin-toolchain graduate --list                                          # list .dsh-created-plugins prototypes
npx dsh-plugin-toolchain graduate my-page --name dsh-my-page --dir ./dsh-my-page  # graduate Create Mode prototype (supports --dry-run)
npx dsh-plugin-toolchain init --dir . --profile minimal                           # bootstrap devDependencies & scripts (--dry-run supported)
npx dsh-plugin-toolchain verify --dir . --unit --load                             # V0 static + V1 unit + V2 one-shot worker load probe
npx dsh-plugin-toolchain audit <npm-spec> --deps-tree                             # zero-execution pre-install audit (or --dir <dir>)
npx dsh-plugin-toolchain publish-check --dir . --pack                             # publish contract + security + tarball dry-run
npx dsh-plugin-toolchain diagnose --profile-dir <dir> --plugin <pkg> --dump
npx dsh-plugin-toolchain compat --mode manifest --dir .                           # or --mode runtime / --mode fingerprint
npx dsh-plugin-toolchain preflight --dir .
npx dsh-plugin-toolchain matrix                                                   # 4-layer, 14-package matrix (alias: list)
npx dsh-plugin-toolchain tiers                                                    # host / minimal / e2e tier breakdown
npx dsh-plugin-toolchain repro --plugin . --profile-dir <dir> --out .
npx dsh-plugin-toolchain skill print                                              # or: skill install --dir ~/.agents/skills
```

Add `--json` to any inspection or bootstrap command for machine-readable output.

## Isolation Boundary & Safety Notes

- **Software state isolation vs. OS isolation**: `dsh-isolated-env` isolates `DSH_HOME`, profiles, workspace files, and ports to prevent polluting your real `~/.dsh`, but plugin Host code still executes under your OS user account. For untrusted plugins or destructive checks, combine offline `audit` with OS/hardware isolation (Windows Sandbox or a disposable cloud VM).
- Never target your real `~/.dsh` for automated tests or probes.
- Never hand-write shell deletion commands (`Remove-Item`, `rm -rf`) or PowerShell `$home = ...` assignments against test homes; delegate cleanup to `safeRemoveHome`.
- Review `repro` bundles before sharing publicly — redaction is heuristic.

## License

MIT
