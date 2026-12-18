# dsh-plugin-diagnose

English | [简体中文](./README.zh-CN.md)

Answer "my DSH plugin is installed but nothing shows up": version-aware, file-level checks (dependency declared, install / dangling link, `dsh.bundle`, patch file, `client.js`) plus optional official `--dump-config` warnings. Built on [`dsh-plugin-compat`](https://www.npmjs.com/package/dsh-plugin-compat).

> Part of [**dsh-plugin-toolchain**](https://github.com/metal-huang/dsh-plugin-toolchain) — the 13-package testing, isolated runtime, benchmarking, and quality-gate toolchain for DeepSeek Harness (DSH) plugin authors.

| Stage | Packages |
|---|---|
| **Scaffold & Unit** | [dsh-plugin-scaffold-kit](https://www.npmjs.com/package/dsh-plugin-scaffold-kit) · [dsh-plugin-testkit](https://www.npmjs.com/package/dsh-plugin-testkit) |
| **Isolated E2E & UI** | [dsh-plugin-e2e](https://www.npmjs.com/package/dsh-plugin-e2e) · [dsh-isolated-env](https://www.npmjs.com/package/dsh-isolated-env) · [dsh-llm-mock](https://www.npmjs.com/package/dsh-llm-mock) · [dsh-plugin-ui-actions](https://www.npmjs.com/package/dsh-plugin-ui-actions) · [dsh-session-assert](https://www.npmjs.com/package/dsh-session-assert) |
| **Benchmark & Diagnose** | [dsh-plugin-bench](https://www.npmjs.com/package/dsh-plugin-bench) · [dsh-plugin-compat](https://www.npmjs.com/package/dsh-plugin-compat) · **dsh-plugin-diagnose** *(this package)* · [dsh-plugin-repro](https://www.npmjs.com/package/dsh-plugin-repro) |
| **Release & Gate** | [dsh-plugin-publish-check](https://www.npmjs.com/package/dsh-plugin-publish-check) · [dsh-plugin-gate-kit](https://www.npmjs.com/package/dsh-plugin-gate-kit) |

## Install

```bash
npm i -D dsh-plugin-diagnose
# or run it straight from the registry
npx dsh-plugin-diagnose --profile-dir ~/.dsh/profiles/web
```

- Node `>= 22.15.0`, DSH `>= 0.2.2-rc.5` (see `engines` in `package.json`).
- Runtime dependency: `dsh-plugin-compat` (provides every check).

## Quick start

```bash
npx dsh-plugin-diagnose --profile-dir ~/.dsh/profiles/web --plugin dsh-my-plugin
```

Output looks like this (paths shortened; the check names and hints really are Chinese):

```text
doctor: profile=/home/me/.dsh/profiles/web  plugin=dsh-my-plugin
  ✓ dsh-my-plugin 声明依赖  ^0.1.0
  ✓ dsh-my-plugin 已安装  /home/me/dev/dsh-my-plugin
  ✓ dsh-my-plugin 包版本  dsh-my-plugin@0.1.0
  ✓ dsh-my-plugin dsh.bundle  declared
  ✓ dsh-my-plugin cordis patch  ./cordis.patch.yml
  ✗ dsh-my-plugin client 产物缺失（UI 不显示）   → 在插件目录执行 build

=== 结论: ✗ 1 个问题 ===
```

Exit code is `1` because one check failed. Fix the hint (`npm run build` in the plugin directory), rerun, and the line turns into `✓ ... client 产物 client.js  exists` with `=== 结论: ✓ 健康 ===`.

Checking the whole profile (no `--plugin`) plus the official dump:

```bash
npx dsh-plugin-diagnose --profile-dir ~/.dsh/profiles/web --dsh "$DSH_CLI" --dump
```

## Usage

```bash
dsh-plugin-diagnose [--profile-dir <profileDir>] [--plugin <pkgName>] [--dsh <dshCli>] [--dump]
dsh-plugin-diagnose --help
```

## Options

| Option | Default | Meaning |
|---|---|---|
| `--profile-dir <dir>` | `process.cwd()` | The profile directory to inspect (e.g. `~/.dsh/profiles/web`). **Must be a real DSH profile** — see [Notes](#notes). |
| `--plugin <name>` | all `dependencies` of the profile | Check only this one package instead of every declared dependency. |
| `--dsh <cli>` | none | Path to the `dsh` executable. Used to print the DSH version (`--version`) and, with `--dump`, to run `--dump-config`. |
| `--dump` | off | Also run the official `--dump-config` and report patch/error warnings. If the CLI is missing or the command is unavailable, it says so and the run falls back to file-level checks only — it never fails because of the dump. |
| `--help`, `-h` | — | Print usage, exit `0`. |

## What it checks

Every row comes from `runFileChecks(profileDir, { plugin })` in `dsh-plugin-compat`; a `✗` row counts as an issue, a `⚠` row does not.

| Check | Passes when | On failure |
|---|---|---|
| dependency declared | the package appears in the profile's `dependencies` | `✗ … 未在 profile dependencies 声明`, fix hint `dsh plugin --profile <p> add <name>` |
| installed | `<profile>/node_modules/<name>` exists | `✗ … 未安装（node_modules 无此包）`, fix hint "reinstall the plugin" |
| link alive | `realpath` of that path resolves | `✗ … 符号链接悬空`, fix hint "rebuild the link / rebuild + release, then reinstall" |
| package manifest | the installed `package.json` parses | `✗ … package.json 读不到` |
| package version | the installed `package.json` parses (this row is skipped entirely when the package is not installed) | — |
| `dsh.bundle` | `dsh.bundle` is set | `⚠ … 无 dsh.bundle` (library package, or wrong shape) |
| patch file | `dsh.bundle.patch` is a string **and** the file exists inside the package; no row at all when `patch` is not a string | `✗ … cordis patch 文件缺失`, fix hint "check `files` / patch path" |
| `client.js` | only when the package declares `dsh.bundle` **and** (`dsh.client` or `exports["./client"]`); pass when the artifact exists at the path declared by `exports["./client"]`, otherwise fall back to a root `client.js` (whether the declared path is missing or none is declared) | `✗ … client 产物缺失（UI 不显示）`, fix hint "run the build in the plugin directory" |

The `client.js` check is skipped entirely for packages without `dsh.bundle`, so plain libraries do not get a false "missing client".

## API

`src/index.mjs` is a one-line re-export; every function below comes from `dsh-plugin-compat`.

| Export | Signature | Returns / does |
|---|---|---|
| `runFileChecks` | `(profileDir, { plugin } = {})` | `{ profileDir, plugin, checks, issues, notes }`; each check is `{ status: 'ok' \| 'warn' \| 'bad', name, detail, fix }`. `bad` → `issues`, `warn` → `notes`. |
| `detectVersion` | `(dshCli)` | `{ dshCli, version, ok, firstStderrLine }`. Runs `<cli> --version` and takes the first stdout line. |
| `runDsh` | `(dshCli, args, { env, cwd } = {})` | `{ status, stdout, stderr, error }`. Always spawned through a shell (so Windows `.cmd` works), 120 s timeout, every argument quoted. |
| `extractWarnings` | `(result)` | `string[]` — lines from stdout+stderr matching `patch: entry … not found` or `error:`. |

```js
import { runFileChecks } from 'dsh-plugin-diagnose'

const r = runFileChecks('/home/me/.dsh/profiles/web', { plugin: 'dsh-my-plugin' })
if (r.issues.length) process.exitCode = 1
```

## Exit codes

| Code | When |
|---|---|
| `0` | No failing check (`✓ 健康`). Warnings alone still exit `0`. |
| `1` | At least one `✗` check, **or** `--profile-dir` is not a profile directory. |
| `2` | Usage error: unknown option, missing option value, or extra positional argument. |

## Notes

- **It refuses to run outside a profile directory.** `--profile-dir` must contain a `package.json` whose `dsh.profile` field is set. Anything else exits `1` with `这不是 profile 目录（…）` — the tool never reports a plain Node project as "healthy". Since the default is the current directory, running it inside a plugin checkout fails this way on purpose.
- **No `--opt=value` form.** `--profile-dir=..` is rejected as an unknown option (exit `2`); write `--profile-dir ..`.
- **No positional arguments.** A bare `extra` argument exits `2`.
- **Warnings do not fail the run.** A package without `dsh.bundle` prints `⚠` and the verdict stays `✓ 健康  ⚠ 1`, exit `0`.
- **`--dump` needs `--dsh`.** Without it you get `⚠ 未提供 --dsh，跳过 dump`; if the CLI exists but `--dump-config` fails, the note says so and file-level checks still stand.
- **It does not start DSH.** The only runtime interaction is `--version` / `--dump-config`. Runtime behaviour (plugin throwing on load, slot never rendering) is out of scope — use `dsh-plugin-e2e` for that.
- **Console text is Chinese.** Check names and fix hints are emitted in Chinese; parse the `✓ ⚠ ✗` prefix and the exit code if you need machine-readable results, or call `runFileChecks` directly.

## License

MIT
