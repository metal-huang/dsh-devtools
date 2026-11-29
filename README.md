# dsh-devtools

English | [简体中文](./README.zh-CN.md)

A toolbox for **developing, testing, diagnosing and publishing DeepSeek Harness (DSH) plugins**. 13 packages, one goal: make plugin development stop being guesswork.

```bash
npm i -D dsh-plugin-e2e        # end-to-end testing for DSH plugins
npx dsh-plugin-e2e install-browser
npx dsh-plugin-e2e init        # generate e2e.config.mjs + a spec skeleton
npx dsh-plugin-e2e run         # isolated dsh web + mock model + Playwright
```

## Why

Writing a DSH plugin is easy until you need to answer: *does it actually work in the real UI? why is my plugin installed but not showing up? is it still compatible with the newest DSH? will the published package break for users?* This repo answers those with small, composable tools instead of one giant framework.

## Packages

### Core (versioned together)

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

## This repository

```bash
npm install
npm run check          # gate: preflight + deps + lint + dup + format + tests + selfcheck (publish-contract CLI per package) + consumer smoke
npm run selfcheck      # dogfood: publish-check every package
npm run e2e:smoke      # one-shot e2e smoke: scaffold -> build -> e2e, safe path, auto create/clean temp homes
npm run publish:plan   # dependency-ordered publish plan (offline)
npm run publish:dry    # per-package npm publish --dry-run
npm run publish:packages  # real publish, dependency order, stops on first failure
```

**What `e2e:smoke` proves:** it uses this repo's `scaffold-kit` to generate a temporary plugin, then drives a real isolated DSH and browser with this repo's own E2E/mock tools. This is a **toolchain self-check**, not a product self-test: the generated plugin is not one of this repository's published packages, and this command does not establish E2E coverage of the repository's own product behavior.

- `gate/` — this repo's own gate (lint / duplication / format / dependency edges / consumer smoke).
- `docs/` — specs, test notes, backlog.
- `AGENTS.md` — rules for agents and humans working here.

## Notes on safety

- Tools that delete directories only ever touch **their own temp prefixes** (`dsh-isolated-env-*`, `dsh-e2e-stdio-*`). A home you pass in explicitly (`home` / `DSH_E2E_HOME`) is **never deleted** — that protection is registered globally so it holds across processes.
- `dsh-plugin-repro` redacts common secret shapes before writing anything, but it is **heuristic**: review before pasting a repro bundle into a public issue.
- Concurrent e2e runs are bounded by a machine-wide slot semaphore (`%TEMP%/dsh-e2e-slots/`); override with `DSH_E2E_MAX_PARALLEL`.

## License

MIT
