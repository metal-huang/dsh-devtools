# dsh-plugin-toolchain

English | [简体中文](./README.zh-CN.md)

**Unified DeepSeek Harness (DSH) plugin entry, native `SkillProvider`, 4 read-only Agent tools, and lightweight CLI for the 14-package `dsh-plugin-toolchain` ecosystem.**

Install once inside DSH to equip the Agent with full-lifecycle plugin engineering guidance and read-only inspection tools — with **zero heavy dependencies** and **zero install scripts** (no `playwright-core` or browser binaries pulled into your DSH profile).

## Quick Start

### Install as a DSH Plugin

```bash
dsh plugin add dsh-plugin-toolchain
```

Once enabled, DSH automatically mounts:
- **Bundled Skill (`dsh-plugin-toolchain`)** via native `SkillProvider` (`rank: 600`, `source: 'bundled'`, model- and user-invocable)
- **4 Read-Only Agent Tools** with honest concurrency classification, async `AbortSignal` cancellation + 15s timeout on subprocess paths, and strict DSH `output.schema`

Compatible with DSH `0.2.x` and `0.3.x` (`engines.dsh: >=0.2.2-rc.5`): top-level `inject` is empty (`[]`) and optional `skills` / `tools` services attach independently via `ctx.inject`, so the plugin loads and unloads cleanly whether `skills`, `tools`, both, or neither are present.

### Cross-Agent Skill Installation

```bash
npx skills add metal-huang/dsh-plugin-toolchain
```

Or copy the bundled `SKILL.md` into any local skills directory:

```bash
npx dsh-plugin-toolchain install-skill --dir ~/.agents/skills
```

## Built-In Read-Only Agent Tools

All four tools never create, modify, or delete user files, never create temp directories inside Agent execution, and resolve missing `dir` strictly from the active session `cwd` (failing loudly when neither explicit path nor session `cwd` is available, rather than silently using host `process.cwd()`):

| Tool | Backed By | Concurrency & Subprocess Behavior | Purpose |
|---|---|---|---|
| `dsh_toolchain_diagnose` | `dsh-plugin-diagnose` | Pure FS parallel-safe by default (`dump: false`, no `dshCli`); exclusive async cancellable `spawn` (15s timeout) when `dump: true` or `dshCli` is passed. Reports explicit `dumpStatus: "skipped"` when `dsh` CLI is absent. | Diagnose why a plugin installed in a DSH profile is not taking effect (deps, links, `dsh.bundle`, `cordis.patch.yml`, client entry, optional `--dump-config` warnings). |
| `dsh_toolchain_publish_check` | `dsh-plugin-publish-check` | Pure FS static read-only, always parallel-safe. Never runs `npm pack` or lifecycle scripts; guides terminal `npx dsh-plugin-toolchain publish-check --dir <dir> --pack` for tarball dry-run. | Static validation of a plugin directory against npm publish and DSH bundle contracts. |
| `dsh_toolchain_compat` | `dsh-plugin-compat` | `mode: "manifest"` (default): pure FS parallel-safe. `mode: "runtime"`: exclusive async cancellable `dsh --version` + `--help` probe (15s timeout, zero temp dirs). | Validate a plugin's DSH compatibility manifest or probe installed DSH CLI version & capabilities. |
| `dsh_toolchain_preflight` | `dsh-plugin-gate-kit` | Pure FS static read-only, always parallel-safe. Returns `status: "skipped_no_node_modules"` (`checked: false`) when `node_modules` is absent. | Detect cross-OS native optional dependencies inside `node_modules` (e.g., Linux binaries on Windows). |

## Unified CLI

```bash
npx dsh-plugin-toolchain list
npx dsh-plugin-toolchain preflight --dir .
npx dsh-plugin-toolchain compat --mode manifest --dir .
npx dsh-plugin-toolchain compat --mode runtime --dsh "$DSH_CLI"
npx dsh-plugin-toolchain compat --mode fingerprint --dsh "$DSH_CLI"
npx dsh-plugin-toolchain diagnose --profile-dir <profileDir> --plugin <pkg> --dump
npx dsh-plugin-toolchain publish-check --dir . --pack
npx dsh-plugin-toolchain repro --plugin . --profile-dir <profileDir> --out .
npx dsh-plugin-toolchain print-skill
npx dsh-plugin-toolchain install-skill --dir ~/.agents/skills
```

Add `--json` to `list`, `diagnose`, `publish-check`, `compat`, `preflight`, `repro`, or `install-skill` for machine-readable output.

## 14-Package Toolchain Matrix

### Unified Entry & Bundled Lightweight Packages (installed with `dsh-plugin-toolchain`)

| Package | Role |
|---|---|
| **`dsh-plugin-toolchain`** | Unified DSH plugin entry (`SkillProvider` + 4 read-only Agent tools + CLI). |
| `dsh-plugin-compat` | DSH version detection, capability fingerprinting, and reusable file checks. |
| `dsh-plugin-diagnose` | Profile & plugin wiring diagnostics + `--dump-config` warning extraction. |
| `dsh-plugin-publish-check` | npm publish & DSH bundle metadata / tarball completeness checks. |
| `dsh-plugin-gate-kit` | Cross-OS native `node_modules` preflight check and `gate/preflight.mjs` generator. |
| `dsh-plugin-repro` | Redacted bug-report reproduction bundle collector. |

### Heavy / Browser / Dev Packages (invoked on demand via `npx` or `devDependencies`)

| Package | Command / Usage | Role |
|---|---|---|
| `dsh-plugin-e2e` | `npx dsh-plugin-e2e run` | Isolated DSH E2E runner (`browser` / `http` / `stdio` / `desktop`) + mock LLM + Playwright. |
| `dsh-isolated-env` | `npm i -D dsh-isolated-env` | Programmatic throwaway `DSH_HOME` instance manager, concurrency gate, and safe cleanup. |
| `dsh-llm-mock` | `npm i -D dsh-llm-mock` | Scriptable OpenAI-compatible mock LLM server (`success` / `stall` / `tool_call`). |
| `dsh-plugin-ui-actions` | `npm i -D dsh-plugin-ui-actions` | Playwright helper kit for DSH web UI, geometry, golden pixels, and aria snapshots. |
| `dsh-session-assert` | `npm i -D dsh-session-assert` | Multi-frame zstd session log decoder and turn/content assertions (`Node >= 22.15.0`). |
| `dsh-plugin-scaffold-kit` | `npx dsh-plugin-scaffold-kit init` | Scaffold a new DSH UI plugin repo with bundle manifest, patch, build, E2E, and preflight. |
| `dsh-plugin-testkit` | `npm i -D dsh-plugin-testkit` | Browserless client-half unit-test sandbox (`__ModuleLoader__` + React stub). |
| `dsh-plugin-bench` | `npx dsh-plugin-bench run` | Per-turn latency benchmarking (`min`/`mean`/`p50`/`p95`/`max`) and baseline diffing. |

## Safety Notes

- Never target your real `~/.dsh` for automated tests or probes; always use `dsh-isolated-env` / `dsh-plugin-e2e` temporary homes.
- Never hand-write shell deletion commands (`Remove-Item`, `rm -rf`) or PowerShell `$home = ...` assignments against test homes; delegate cleanup to `safeRemoveHome`.
- Review `repro` bundles before sharing publicly — redaction is heuristic.

## License

MIT
