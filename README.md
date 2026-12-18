# dsh-plugin-toolchain

English | [简体中文](./README.zh-CN.md)

**A 4-layer, 14-package engineering, pre-install security auditing, state-isolated testing, and paired A/B benchmarking toolchain for DeepSeek Harness (DSH) plugins.**

You only need to remember one package name: **`dsh-plugin-toolchain`**. It acts as the ultra-light pure-JS entry inside DSH (native `SkillProvider` + 5 read-only Agent tools + CLI, zero browser or native build dependencies) and bootstraps heavier testing tiers (`minimal` / `e2e`) into plugin repositories on demand.

## Quick Start (One Entry, Three Tiers)

### 1. Inside DSH (`host` tier — end users & plugin authors)

```bash
dsh plugin add dsh-plugin-toolchain
```

Adds the bundled `dsh-plugin-toolchain` skill and 5 strictly read-only Agent tools (`dsh_toolchain_audit_package`, `dsh_toolchain_diagnose`, `dsh_toolchain_publish_check`, `dsh_toolchain_compat`, `dsh_toolchain_preflight`) with zero Playwright/browser dependencies and zero install scripts.

### 2. Pre-Install Offline Security Audit (zero execution)

```bash
npx dsh-plugin-toolchain audit <npm-package-spec> --deps-tree
```

Downloads and extracts the tarball safely in pure Node without running any lifecycle scripts — reporting binary magic bytes (including disguised binaries), script executables, wasm modules, bundled `node_modules`, native deps, and recursive transitive install hooks.

### 3. Bootstrap a Plugin Repository (`minimal` or `e2e` tier)

```bash
# Pure-Node dev/test tier (zero browser dependencies)
npx dsh-plugin-toolchain init --dir . --profile minimal

# Full browser E2E + paired interleaved A/B benchmark tier (extends minimal)
npx dsh-plugin-toolchain init --dir . --profile e2e
pnpm install
```

Cross-agent skill installation & inspection:

```bash
npx skills add metal-huang/dsh-plugin-toolchain
npx dsh-plugin-toolchain matrix
npx dsh-plugin-toolchain tiers
```

## Four-Layer Architecture (14 Packages)

### L0 — Unified Host Entry

| Package | What it does |
|---|---|
| **[dsh-plugin-toolchain](./packages/dsh-plugin-toolchain)** | Pure-JS DSH plugin entry (`dsh plugin add dsh-plugin-toolchain`): native `SkillProvider`, 5 read-only Agent tools, `minimal`/`e2e` workspace bootstrapper, and unified CLI. Zero heavy deps. |

### L1 — Static & Security Checks (bundled with `dsh-plugin-toolchain`)

| Package | What it does |
|---|---|
| [dsh-plugin-publish-check](./packages/dsh-plugin-publish-check) | Publish-readiness contract checks, offline binary magic / script / install-hook / `node_modules` security inspection, recursive transitive install-script scan, and safe zero-execution npm tarball audit (`auditNpmPackage`). |
| [dsh-plugin-compat](./packages/dsh-plugin-compat) | DSH version detection, capability fingerprinting, and reusable profile/plugin file checks. |
| [dsh-plugin-diagnose](./packages/dsh-plugin-diagnose) | Diagnoses "plugin installed but not taking effect": deps, links, `dsh.bundle`, `cordis.patch.yml`, client entry, and `--dump-config` warnings. |
| [dsh-plugin-gate-kit](./packages/dsh-plugin-gate-kit) | Cross-OS native `node_modules` preflight check plus `init` for `gate/preflight.mjs`. |
| [dsh-plugin-repro](./packages/dsh-plugin-repro) | Collects redacted bug-report bundles (versions, environment, manifest, diagnostics, optional E2E logs). |

### L2 — Software State Isolation & Mock (`minimal` tier)

| Package | What it does |
|---|---|
| [dsh-isolated-env](./packages/dsh-isolated-env) | Programmatic **software state isolation**: temporary `DSH_HOME`, shipped profile, plugin wiring, mock provider, seeded workspace, global concurrency gate, and `safeRemoveHome` cleanup. (Isolates state/config/ports — **not** an OS security sandbox.) |
| [dsh-llm-mock](./packages/dsh-llm-mock) | Self-contained OpenAI-compatible scriptable mock LLM server (`success` / `stall` / `tool_call`). No DSH source tree, no API key. |
| [dsh-plugin-testkit](./packages/dsh-plugin-testkit) | Browserless client-half unit-test sandbox (fake `window.__ModuleLoader__` + React stub) for fast slot assertions. |
| [dsh-session-assert](./packages/dsh-session-assert) | Multi-frame zstd session log decoder and structured assertions (`turn/end`, `assistant`, `contains`). |
| [dsh-plugin-scaffold-kit](./packages/dsh-plugin-scaffold-kit) | Scaffolds a new DSH UI plugin repo: bundle manifest, `cordis.patch.yml`, host/client halves, build script, E2E config, and preflight gate. |

### L3 — Browser E2E & Paired Benchmarking (`e2e` tier)

| Package | What it does |
|---|---|
| **[dsh-plugin-e2e](./packages/dsh-plugin-e2e)** | Multi-lane E2E runner (`browser`, `http`, `stdio`, `desktop`): isolated `dsh web` + scripted mock LLM + Playwright + screenshots, traces, and assertions. |
| [dsh-plugin-ui-actions](./packages/dsh-plugin-ui-actions) | Playwright helper kit for DSH web UI: onboarding dismiss, drafts, geometry, golden pixels, and aria snapshots. |
| [dsh-plugin-bench](./packages/dsh-plugin-bench) | Per-turn latency benchmark (min / mean / trimmed mean / p50 / p95 / max / IQR) with `--interleaved` paired A/B baseline diffing to counter thermal and background drift. |

## Requirements

- **Node >= 22.15.0** (`dsh-session-assert` uses `node:zlib` zstd APIs).
- **pnpm** (`packageManager: pnpm@11.1.3` in this repository).
- A DSH runtime for instance-backed commands: set `DSH_CLI` (or have `dsh` on `PATH`).
- A browser for the `browser` E2E lane: bundled Chromium (`pnpm exec dsh-plugin-e2e install-browser`, `channel: 'chromium'`) or system Edge (`channel: 'msedge'`).

## Typical Workflows

**Audit an npm plugin before installing it**
```bash
npx dsh-plugin-toolchain audit <pkg> --deps-tree
```

**Bootstrap a plugin repo and verify publish contracts**
```bash
npx dsh-plugin-toolchain init --dir . --profile minimal
pnpm install
pnpm run preflight
pnpm run check:publish
```

**Run browser E2E and paired interleaved A/B benchmark**
```bash
npx dsh-plugin-toolchain init --dir . --profile e2e
pnpm install
pnpm exec dsh-plugin-e2e install-browser
pnpm run test:e2e
npx dsh-plugin-bench run --config dsh-e2e.config.mjs --baseline base.config.mjs --runs 5 --interleaved
```

**Diagnose an inactive plugin or collect a redacted repro bundle**
```bash
npx dsh-plugin-toolchain diagnose --profile-dir <profileDir> --plugin dsh-my-plugin --dump
npx dsh-plugin-toolchain repro --plugin . --profile-dir <profileDir> --dsh "$DSH_CLI"
```

## Drop-in Snippet for Your Plugin's AGENTS.md / CLAUDE.md

```markdown
## DSH Plugin Toolchain (`dsh-plugin-toolchain`)
- Unified CLI & matrix: `npx dsh-plugin-toolchain matrix` / `npx dsh-plugin-toolchain tiers`
- Zero-execution pre-install / pre-publish security audit: `npx dsh-plugin-toolchain audit --dir . --deps-tree`
- Bootstrap dev/test tier: `npx dsh-plugin-toolchain init --dir . --profile minimal` (or `--profile e2e`)
- Cross-OS native `node_modules` preflight: `npx dsh-plugin-toolchain preflight --dir .`
- Check DSH manifest / runtime compatibility: `npx dsh-plugin-toolchain compat --mode manifest --dir .`
- Diagnose "installed but not taking effect": `npx dsh-plugin-toolchain diagnose --profile-dir <profile> --plugin <pkg> --dump`
- Run state-isolated E2E (never target real `~/.dsh`; never hand-write temp-home deletion): `npx dsh-plugin-e2e run`
- Run paired interleaved A/B latency benchmark: `npx dsh-plugin-bench run --config dsh-e2e.config.mjs --baseline base.config.mjs --runs 5 --interleaved`
- Validate publish metadata, security, and tarball entries: `npx dsh-plugin-toolchain publish-check --dir . --pack`
- Collect a redacted bug-report bundle: `npx dsh-plugin-toolchain repro --plugin . --profile-dir <profile>`
```

## This Repository

```bash
pnpm install
pnpm run check          # gate: preflight + deps + package contracts + script safety + lint + dup + format + tests + selfcheck + consumer smoke
pnpm run selfcheck      # dogfood: publish-check every package
pnpm run e2e:smoke      # one-shot e2e smoke: scaffold -> build -> e2e, safe path, auto create/clean temp homes
pnpm run publish:plan   # dependency-ordered publish plan (offline)
pnpm run publish:dry    # per-package npm publish --dry-run
pnpm run publish:packages  # real publish, dependency order, stops on first failure
```

**What `e2e:smoke` proves:** it uses this repo's `scaffold-kit` to generate a temporary plugin, then drives a real isolated DSH and browser with this repo's own E2E/mock tools. This is a **toolchain self-check**, not a product self-test of this repository's published packages.

## Isolation Boundary & Safety

- **Software state isolation vs. OS/hardware isolation**: `dsh-isolated-env` separates `DSH_HOME`, profiles, workspaces, and ports so tests do not touch real `~/.dsh`; it does **not** restrict OS privileges of loaded Host plugin code. Use Windows Sandbox or a disposable cloud VM when running untrusted code dynamically.
- Tools that remove temporary homes only ever touch their own temp prefixes (`dsh-isolated-env-*`, `dsh-e2e-stdio-*`). An explicitly supplied home (`home` / `DSH_E2E_HOME`) is registered globally and **never deleted**.
- `dsh-plugin-repro` redacts common secret patterns heuristically; review generated bundles before posting publicly.
- Concurrent E2E runs are bounded by a machine-wide slot semaphore (`%TEMP%/dsh-e2e-slots/`); override with `DSH_E2E_MAX_PARALLEL`.

## License

MIT
