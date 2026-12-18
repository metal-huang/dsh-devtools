# dsh-plugin-toolchain

English | [简体中文](./README.zh-CN.md)

**The End-to-End Testing, Isolated Runtime, Benchmarking & Quality Gate Toolchain for DeepSeek Harness (DSH) Plugin Authors.**

This repository provides both a **unified lightweight DSH plugin entry (`dsh-plugin-toolchain`)** and composable `devDependencies` / CLIs for plugin authors developing, testing, diagnosing, and shipping DSH plugins — distinct from end-user runtime DevTools plugins (such as in-app profilers, token inspectors, or MCP debug panels). 14 composable packages, one goal: turn plugin verification from guesswork into repeatable checks.

### Unified Entry (Recommended)

Install the lightweight plugin directly in DSH (adds the bundled `dsh-plugin-toolchain` skill + 4 read-only Agent tools, zero heavy deps / zero install scripts):

```bash
dsh plugin add dsh-plugin-toolchain
```

Or install the skill into other coding agents / run the unified CLI directly:

```bash
npx skills add metal-huang/dsh-plugin-toolchain
npx dsh-plugin-toolchain list
npx dsh-plugin-toolchain publish-check --dir . --pack
```

### Heavy E2E Runner (On Demand)

```bash
npm i -D dsh-plugin-e2e        # end-to-end testing for DSH plugins
npx dsh-plugin-e2e install-browser
npx dsh-plugin-e2e init        # generate e2e.config.mjs + a spec skeleton
npx dsh-plugin-e2e run         # isolated dsh web + mock model + Playwright
```

## When to use

- **Want one lightweight DSH plugin + Agent skill + CLI for the whole toolchain?** → **[`dsh-plugin-toolchain`](./packages/dsh-plugin-toolchain)** (`dsh plugin add dsh-plugin-toolchain`, bundles native `SkillProvider`, 4 read-only Agent tools, and unified CLI; zero Playwright/browser deps).
- **Need a throwaway DSH instance without touching your real `~/.dsh`?** → [`dsh-isolated-env`](./packages/dsh-isolated-env) (temp `DSH_HOME`, shipped profile, plugin wiring, mock provider, seeded workspace, safe cleanup, concurrency gate).
- **Want repeatable browser / HTTP / stdio E2E tests in local dev and CI?** → [`dsh-plugin-e2e`](./packages/dsh-plugin-e2e) (isolated `dsh web` + scripted mock LLM + Playwright + screenshots, traces, and assertions).
- **Need to measure whether your plugin slows down turns?** → [`dsh-plugin-bench`](./packages/dsh-plugin-bench) (run an E2E config N times for min/mean/p50/p95/max latency and baseline diffs).
- **Plugin installed, but nothing shows up in DSH?** → [`dsh-plugin-diagnose`](./packages/dsh-plugin-diagnose) (checks deps, links, `dsh.bundle`, patch file, `client.js`, and official `--dump-config` warnings).
- **Shipping to npm or collaborating across Windows / Linux / macOS?** → [`dsh-plugin-publish-check`](./packages/dsh-plugin-publish-check) (verifies package metadata, bin shebangs, and packed tarball entries) and [`dsh-plugin-gate-kit`](./packages/dsh-plugin-gate-kit) (catches cross-OS native `node_modules` mismatches).

## Packages

### Entry

| Package | What it does |
|---|---|
| **[dsh-plugin-toolchain](./packages/dsh-plugin-toolchain)** | Unified lightweight DSH plugin entry (`dsh plugin add dsh-plugin-toolchain`): native `SkillProvider`, 4 read-only Agent tools (`diagnose` / `publish-check` / `compat` / `preflight`), and unified CLI. Zero heavy deps. |

### Core

| Package | What it does |
|---|---|
| **[dsh-plugin-e2e](./packages/dsh-plugin-e2e)** | E2E runner: isolated `dsh web` + scripted mock model + Playwright + perception (events / screenshots / trace / asserts). Four lanes: `browser`, `http`, `stdio`, `desktop`. |
| [dsh-isolated-env](./packages/dsh-isolated-env) | Programmatic isolated DSH environment: temp `DSH_HOME`, shipped profile, plugin wiring, mock provider, seeded workspace, token URL. One call to start/stop. Also owns the **global concurrency gate** and **temp-home sweep**. |
| [dsh-llm-mock](./packages/dsh-llm-mock) | Self-contained OpenAI-compatible scriptable mock LLM server. No DSH source tree, no real key. Sequences: `success` / `stall` / `tool_call`. |
| [dsh-plugin-compat](./packages/dsh-plugin-compat) | DSH version detection, capability fingerprinting, and reusable profile/plugin file checks that other tools build on. |
| [dsh-plugin-diagnose](./packages/dsh-plugin-diagnose) | Answers "my plugin is installed but not taking effect": deps, link, `dsh.bundle`, patch file, `client.js`, plus official `--dump-config` warnings. |
| [dsh-plugin-ui-actions](./packages/dsh-plugin-ui-actions) | Playwright helper kit for DSH UI: launch, dismiss onboarding, localStorage switches, mock POST, type draft, click/waitFor, geometry, golden pixel, aria snapshot. |
| [dsh-session-assert](./packages/dsh-session-assert) | Decode multi-frame zstd session logs and assert on them (`turn/end`, `assistant`, `contains`) — for developers and CI. |

### Tooling

| Package | What it does |
|---|---|
| [dsh-plugin-scaffold-kit](./packages/dsh-plugin-scaffold-kit) | Scaffold a new DSH UI plugin repo: bundle manifest, `cordis.patch.yml`, host/client halves, build script, minimal e2e config, gate preflight. |
| [dsh-plugin-testkit](./packages/dsh-plugin-testkit) | Unit-test a plugin's client half in a sandbox (fake `window.__ModuleLoader__` + React stub), capture slot registrations and assert. Fast tests without a browser. |
| [dsh-plugin-bench](./packages/dsh-plugin-bench) | Benchmark a plugin's per-turn cost: run an e2e config N times, report min/mean/p50/p95/max latency and pass rate, optionally diff against a baseline. |
| [dsh-plugin-publish-check](./packages/dsh-plugin-publish-check) | Publish-readiness check: metadata, entry/bin/files targets actually exist **and are packed**, `dsh.bundle` + patch + `client.js`, runtime deps, optional `npm pack` dry-run. |
| [dsh-plugin-gate-kit](./packages/dsh-plugin-gate-kit) | Cross-OS native-package preflight (the classic "`node_modules` installed by another OS" trap) plus `init` to drop a `gate/preflight.mjs` into a repo. |
| [dsh-plugin-repro](./packages/dsh-plugin-repro) | Collect a reproducible bundle for bug reports: versions, environment (**redacted**), plugin `package.json`, profile diagnostics, optional e2e logs. |

## Requirements

- **Node >= 22.15.0** (the session-log decoder uses `node:zlib`'s zstd API, added in v22.15 / v23.8).
- A DSH runtime for anything that starts an instance: set `DSH_CLI` (or have `dsh` on `PATH`).
- A browser for the `browser` lane: bundled Chromium by default (`npx dsh-plugin-e2e install-browser`, `channel: 'chromium'`), or system Edge (`channel: 'msedge'`).

## Typical workflows

**Starting a new plugin**
```bash
npx dsh-plugin-scaffold-kit init --dir ./my-plugin --name dsh-my-plugin
cd my-plugin && npm install && npm run build
npx dsh-plugin-e2e run
```

**Checking whether a plugin is actually wired up**
```bash
npx dsh-plugin-diagnose --profile-dir ~/.dsh/profiles/web --plugin dsh-my-plugin
```

**Before publishing**
```bash
npx dsh-plugin-publish-check check --dir . --pack
```

**Reporting a bug safely**
```bash
npx dsh-plugin-repro collect --plugin . --profile-dir ~/.dsh/profiles/web --dsh "$DSH_CLI"
```

## Drop-in snippet for your plugin's AGENTS.md / CLAUDE.md

If you maintain a DSH plugin with coding agents, paste this block into your plugin repository's `AGENTS.md` or `CLAUDE.md`:

```markdown
## DSH Plugin Toolchain (`dsh-plugin-toolchain`)
- Scaffold a new UI plugin: `npx dsh-plugin-scaffold-kit init --dir . --name <pkg>`
- Cross-OS native `node_modules` preflight: `npx dsh-plugin-gate-kit preflight`
- Check DSH runtime compatibility: `npx dsh-plugin-compat check`
- Diagnose "installed but not taking effect": `npx dsh-plugin-diagnose --profile-dir <profile> --plugin <pkg>`
- Run isolated E2E (never target real `~/.dsh`; never hand-write temp-home deletion): `npx dsh-plugin-e2e run`
- Benchmark per-turn latency vs. baseline: `npx dsh-plugin-bench run --config e2e.config.mjs --runs 5`
- Validate publish metadata and tarball entries: `npx dsh-plugin-publish-check check --dir . --pack`
- Collect a redacted bug-report bundle: `npx dsh-plugin-repro collect --plugin . --profile-dir <profile>`
```

## This repository

```bash
pnpm install
pnpm run check          # gate: preflight + deps + lint + dup + format + tests + selfcheck (publish-contract CLI per package) + consumer smoke
pnpm run selfcheck      # dogfood: publish-check every package
pnpm run e2e:smoke      # one-shot e2e smoke: scaffold -> build -> e2e, safe path, auto create/clean temp homes
pnpm run publish:plan   # dependency-ordered publish plan (offline)
pnpm run publish:dry    # per-package npm publish --dry-run
pnpm run publish:packages  # real publish, dependency order, stops on first failure
```

**What `e2e:smoke` proves:** it uses this repo's `scaffold-kit` to generate a temporary plugin, then drives a real isolated DSH and browser with this repo's own E2E/mock tools. This is a **toolchain self-check**, not a product self-test: the generated plugin is not one of this repository's published packages, and this command does not establish E2E coverage of the repository's own product behavior.

- `gate/` — this repo's own gate (lint / duplication / format / dependency edges / consumer smoke).
- `docs/` — implementation notes (`docs/impl/`) and E2E testing guides & CI templates (`docs/test/`).
- `AGENTS.md` — rules for agents and humans working here.

## Notes on safety

- Tools that delete directories only ever touch **their own temp prefixes** (`dsh-isolated-env-*`, `dsh-e2e-stdio-*`). A home you pass in explicitly (`home` / `DSH_E2E_HOME`) is **never deleted** — that protection is registered globally so it holds across processes.
- `dsh-plugin-repro` redacts common secret shapes before writing anything, but it is **heuristic**: review before pasting a repro bundle into a public issue.
- Concurrent e2e runs are bounded by a machine-wide slot semaphore (`%TEMP%/dsh-e2e-slots/`); override with `DSH_E2E_MAX_PARALLEL`.

## License

MIT
