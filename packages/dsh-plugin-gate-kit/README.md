# dsh-plugin-gate-kit

English | [简体中文](./README.zh-CN.md)

Minimum gate bootstrap for a DSH plugin repo: a **cross-OS native-package preflight** (the classic "`node_modules` was installed by another OS" trap) plus `init` to drop a `gate/preflight.mjs` into your repo.

> Part of [**dsh-plugin-toolchain**](https://github.com/metal-huang/dsh-plugin-toolchain) — the 13-package testing, isolated runtime, benchmarking, and quality-gate toolchain for DeepSeek Harness (DSH) plugin authors.

| Stage | Packages |
|---|---|
| **Scaffold & Unit** | [dsh-plugin-scaffold-kit](https://www.npmjs.com/package/dsh-plugin-scaffold-kit) · [dsh-plugin-testkit](https://www.npmjs.com/package/dsh-plugin-testkit) |
| **Isolated E2E & UI** | [dsh-plugin-e2e](https://www.npmjs.com/package/dsh-plugin-e2e) · [dsh-isolated-env](https://www.npmjs.com/package/dsh-isolated-env) · [dsh-llm-mock](https://www.npmjs.com/package/dsh-llm-mock) · [dsh-plugin-ui-actions](https://www.npmjs.com/package/dsh-plugin-ui-actions) · [dsh-session-assert](https://www.npmjs.com/package/dsh-session-assert) |
| **Benchmark & Diagnose** | [dsh-plugin-bench](https://www.npmjs.com/package/dsh-plugin-bench) · [dsh-plugin-compat](https://www.npmjs.com/package/dsh-plugin-compat) · [dsh-plugin-diagnose](https://www.npmjs.com/package/dsh-plugin-diagnose) · [dsh-plugin-repro](https://www.npmjs.com/package/dsh-plugin-repro) |
| **Release & Gate** | [dsh-plugin-publish-check](https://www.npmjs.com/package/dsh-plugin-publish-check) · **dsh-plugin-gate-kit** *(this package)* |

## Install

```bash
npm i -D dsh-plugin-gate-kit
```

## Quick start

```bash
# is this node_modules safe for the current OS?
npx dsh-plugin-gate-kit preflight

# scaffold gate/preflight.mjs into a repo (idempotent)
npx dsh-plugin-gate-kit init --dir .

# preflight + what gate pieces already exist
npx dsh-plugin-gate-kit check --dir .
```

## Usage / API

### CLI

| Command | What it does |
|---|---|
| `preflight` | Detect native packages belonging to a different OS. **Default** — running with no subcommand does this |
| `init` | Write `gate/preflight.mjs` (skipped if it already exists) and print wiring suggestions |
| `check` | Run the preflight **and** report which gate components and `package.json` scripts already exist |

### Options

| Option | Default | Meaning |
|---|---|---|
| `--dir <dir>` | `.` | Directory whose `node_modules` is inspected (for `init`, where `gate/` is written). Must be a **separate token**: `--dir path`, not `--dir=path` |
| `--help`, `-h`, `help` | — | Print usage and exit `0` |

The subcommand must come **first**. `dsh-plugin-gate-kit --dir .` is rejected as `未知子命令: --dir` (exit `2`).

### Exit codes

| Code | Meaning |
|---|---|
| `0` | `preflight` clean / `init` succeeded / `check` found no platform problems |
| `1` | Platform native-package problems found (both `preflight` and `check`) |
| `2` | Usage error: unknown subcommand |

### Programmatic API

```js
import { checkNative, assertNativePlatform } from 'dsh-plugin-gate-kit'

const problems = checkNative(process.cwd())  // [] = clean
assertNativePlatform(process.cwd())          // throws when problems exist
```

| Export | Signature | Returns / does |
|---|---|---|
| `checkNative` | `checkNative(dir)` | Array of `{ type, pkg, detail }`; empty array means clean |
| `assertNativePlatform` | `assertNativePlatform(dir = process.cwd())` | Throws an `Error` listing every problem, with the fix hint |

`type` is either `'wrong-os'` (a native package for another platform) or `'missing-current'` (jscpd installed but its current-platform binary is absent).

## What the preflight detects

It reads `<dir>/node_modules` (scoped packages included) and matches directory names against:

```text
(?:@scope/)?<name>-(windows|linux|darwin)-(x64|arm64|ia32)(-|$)
```

| Rule | Example | Reported as |
|---|---|---|
| Native package for a different OS | `jscpd-linux-x64-gnu` on Windows | `wrong-os` |
| jscpd present but no `jscpd-<currentOS>-*` | `jscpd` installed, no `jscpd-windows-*` | `missing-current` |

The failure message tells you the fix: **reinstall with `npm ci` on the current system** — do not edit `package.json` / `package-lock.json`. Sharing one `node_modules` between Windows and WSL is what causes the mismatch, because npm rewrites `optionalDependencies` native packages for whatever platform is installing.

A missing `node_modules` is not an error — it returns an empty array.

### `init` output

`init` writes `gate/preflight.mjs` and then prints two wiring options:

1. at the top of your dup-gate script: `import { assertNativePlatform } from './preflight.mjs'; assertNativePlatform()`
2. or in `package.json`: `scripts: { "preflight": "node gate/preflight.mjs" }`

Re-running `init` prints `已存在：… （跳过）` and changes nothing.

### `check` output

```text
gate check: .
  ✓ preflight: ok
  gate 组件已存在: dup_check.mjs, lint_runner.mjs, format_check.mjs
  package.json 相关 scripts: check, check:fast, lint, format, dup:check
```

It looks for `gate/dup_check.mjs`, `gate/lint_runner.mjs`, `gate/format_check.mjs`, and any `package.json` script whose name matches `check|dup|lint|format`. This is a **report**, not a gate: missing components are listed, not failed.

## Scope — what this package does *not* do

This is deliberately a **minimum** bootstrap. The full four-layer gate (four Git hooks + three ratchets for lint / duplication / formatting) is **out of scope**. `check` only reports which pieces are missing; it does not install or enforce them. Bring your own gate scheme, or use the scaffold as the preflight step inside it.

## Notes

- The scaffolded `gate/preflight.mjs` is a **simplified copy**, not the package's implementation. Two real differences:
  - it only implements the `wrong-os` rule (no `missing-current` / jscpd check);
  - `checkNative` there returns an array of **strings**, whereas the package's export returns `{ type, pkg, detail }` objects.
  If you depend on the return shape or on the jscpd rule, call the package's `checkNative` / `assertNativePlatform` instead of the generated file.
- The generated script's CLI path calls `checkNative()` with **no argument**, so running `node gate/preflight.mjs` inspects the **current working directory**, not the `--dir` you passed to `init`. Run it from the repo root, or pass a directory explicitly when importing it.
- `--dir` is read positionally; `--dir=value` silently falls back to `.`.
- `init` never overwrites an existing `gate/preflight.mjs` — delete it first if you want a fresh copy.
- Requires **Node >= 22.15.0** (repo-wide baseline).

## License

MIT
