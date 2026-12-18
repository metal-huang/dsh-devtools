# dsh-plugin-repro

English | [简体中文](./README.zh-CN.md)

Collect a **reproducible bundle** for a DSH plugin bug report — versions, environment (redacted), the plugin's `package.json`, profile diagnostics and optional e2e logs — in one folder you can attach to an issue.

> Part of [**dsh-plugin-toolchain**](https://github.com/metal-huang/dsh-plugin-toolchain) — the 13-package testing, isolated runtime, benchmarking, and quality-gate toolchain for DeepSeek Harness (DSH) plugin authors.

| Stage | Packages |
|---|---|
| **Scaffold & Unit** | [dsh-plugin-scaffold-kit](https://www.npmjs.com/package/dsh-plugin-scaffold-kit) · [dsh-plugin-testkit](https://www.npmjs.com/package/dsh-plugin-testkit) |
| **Isolated E2E & UI** | [dsh-plugin-e2e](https://www.npmjs.com/package/dsh-plugin-e2e) · [dsh-isolated-env](https://www.npmjs.com/package/dsh-isolated-env) · [dsh-llm-mock](https://www.npmjs.com/package/dsh-llm-mock) · [dsh-plugin-ui-actions](https://www.npmjs.com/package/dsh-plugin-ui-actions) · [dsh-session-assert](https://www.npmjs.com/package/dsh-session-assert) |
| **Benchmark & Diagnose** | [dsh-plugin-bench](https://www.npmjs.com/package/dsh-plugin-bench) · [dsh-plugin-compat](https://www.npmjs.com/package/dsh-plugin-compat) · [dsh-plugin-diagnose](https://www.npmjs.com/package/dsh-plugin-diagnose) · **dsh-plugin-repro** *(this package)* |
| **Release & Gate** | [dsh-plugin-publish-check](https://www.npmjs.com/package/dsh-plugin-publish-check) · [dsh-plugin-gate-kit](https://www.npmjs.com/package/dsh-plugin-gate-kit) |

## Install

```bash
npm i -D dsh-plugin-repro
# or run it straight from the registry
npx dsh-plugin-repro collect --out ./repro
```

- Node `>= 22.15.0`, DSH `>= 0.2.2-rc.5` (see `engines` in `package.json`).
- Runtime dependency: `dsh-plugin-compat` (version detection + `runFileChecks`).
- `git` on `PATH` if you want `gitHead` collected (optional; absence is recorded, not fatal).

## Quick start

```bash
npx dsh-plugin-repro collect \
  --plugin . \
  --profile-dir ~/.dsh/profiles/web \
  --dsh "$DSH_CLI" \
  --note "button does not render after reload"
```

Real output:

```text
复现包已生成 -> /home/me/repro/dsh-repro-2026-11-26T19-00-30-926Z
文件: manifest.json, env.json, plugin.package.json, profile-checks.json, README.txt
```

The `dsh-repro-<timestamp>/` folder is created inside `--out` (default: the current directory). The timestamp is an ISO-8601 instant with `:` and `.` replaced by `-`.

## Usage

```bash
dsh-plugin-repro collect [--out <dir>] [--plugin <pluginDir>] [--profile-dir <profileDir>] [--dsh <cli>] [--logs <e2eArtifactsDir>] [--note <text>]
dsh-plugin-repro --help
```

`collect` is the default subcommand, so a bare `dsh-plugin-repro` also collects. Options accept both `--out ./x` and `--out=./x`. A lone `--` stops option parsing, but everything after it becomes a positional argument, which then fails the "no extra positionals" check with exit `2` — so `--` is not useful here.

## Options

| Option | Default | Meaning |
|---|---|---|
| `--out <dir>` | `.` | Parent directory for the generated `dsh-repro-<timestamp>/` folder. Created if missing. |
| `--plugin <dir>` | none | Plugin directory. Adds `plugin.package.json` and makes `gitHead` come from **that** repo. Must exist (exit `1` otherwise). |
| `--profile-dir <dir>` | none | Profile directory. Adds `profile-checks.json`. Must exist (exit `1` otherwise). |
| `--dsh <cli>` | none | Path to the `dsh` executable; its version lands in `manifest.dsh`. Must be an existing file (exit `1` otherwise). |
| `--logs <dir>` | none | Directory holding e2e artifacts (`summary.json`, `events.json`). Must exist (exit `1` otherwise). |
| `--note <text>` | none | Free-form reproduction note, stored in `manifest.note` (redacted like everything else). |
| `--help` | — | Print usage, exit `0`. |

## What you get

| File | Written when | Contents |
|---|---|---|
| `manifest.json` | always | `tool`, `toolVersion` (this package's own version, read from its `package.json`), `createdAt`, `node`, `platform`, `arch`, `cwd`, `gitHead`, `gitHeadNote`, `note`, and `dsh: { cli, version, ok }` when `--dsh` was given. |
| `env.json` | always | `DSH_CLI` (`--dsh` or the `DSH_CLI` env var), `DSH_E2E_HOME`, `cwd`. |
| `plugin.package.json` | `--plugin` given and it has a `package.json` | The plugin manifest, parsed as JSON and re-serialized (or written as a string if it does not parse). Either way it goes through redaction. |
| `profile-checks.json` | `--profile-dir` given | Result of `runFileChecks(profileDir, { plugin: null })` — every declared dependency, not just one. On a thrown error, `{ error: "…" }`. |
| `logs-summary.json` | `--logs` given and `summary.json` exists | `summary.json`, parsed and re-serialized (raw string if it does not parse), redacted. |
| `logs-events.json` | `--logs` given and `events.json` exists | `events.json`, same treatment. |
| `logs-README.txt` | `--logs` given but neither file found | Explains the directory does not look like e2e output. |
| `README.txt` | always | One-paragraph description of the bundle and its redaction caveat. |

`gitHead` is read with `git rev-parse HEAD` **inside the `--plugin` directory**, so it is the head of the repo being reported on. With no `--plugin`, or when the plugin directory is not a git repo, `gitHead` is `null` and `gitHeadNote` says which of the two happened — it never falls back to the tool's own repo.

## API

| Export | Signature | Returns |
|---|---|---|
| `collectRepro` | `({ out = '.', plugin = null, profileDir = null, dshCli = null, logs = null, note = null } = {})` | `{ dir, files }` — absolute bundle path and the list of written file names. |
| `redact` | `(value)` | The same value with secret-looking strings and secret-keyed fields replaced by `***`. Recurses through arrays and objects. |

```js
import { collectRepro, redact } from 'dsh-plugin-repro'

const { dir, files } = collectRepro({ out: './repro', plugin: '.', profileDir: '/home/me/.dsh/profiles/web' })
console.log(dir, files)
console.log(redact({ apiKey: 'abc', tokens: 42 })) // { apiKey: '***', tokens: 42 }
```

## Redaction

Everything written goes through `redact` first. In strings:

| Pattern | Becomes |
|---|---|
| `sk-…` (including `sk-proj-…` and `sk-ant-…`) | `sk-***` |
| `?token=…` / `&token=…` in a URL | `?token=***` |
| `Bearer <credential>` | `Bearer ***` |
| `Basic <base64-ish, ≥ 8 chars>` | `Basic ***` |
| `scheme://user:pw@host` | `scheme://user:***@host` |
| `scheme://:pw@host` | `scheme://:***@host` |
| `authorization: …` (not already `Basic`/`Bearer`) | `authorization: ***` |
| `token` / `secret` / `password` / `passwd` / `apiKey` / `openaiKey` / `accessToken` / `refreshToken` followed by `:` or `=` | value replaced by `***` |

In objects, a key matching exactly (case-insensitive) `authorization`, `token`, `access_token`, `refresh_token`, `api_key`, `openai_key`, `secret`, `client_secret`, `password`, `passwd`, `pwd`, `cookie`, `credential`, `private_key` has its whole value replaced with `***`. The match is anchored on purpose, so counters such as `tokens`, `maxTokens`, `prompt_tokens`, `tokenCount` are left intact.

## Exit codes

| Code | When |
|---|---|
| `0` | Bundle written. |
| `1` | A path does not exist (`--plugin`, `--profile-dir`, `--logs`, `--dsh`), or collection threw. |
| `2` | Usage error: unknown option, missing option value, unknown subcommand, or extra positional argument. |

## Notes

- **Redaction is heuristic, not a guarantee.** It matches shapes, so an unusual secret format, a secret split across lines, or a value under a key name not in the list will survive. **Review the bundle by hand before pasting it into a public issue.**
- **It does not read `.env` or `credentials` files.** The bundle contains only what is listed in [What you get](#what-you-get) — nothing is scanned for or harvested from the plugin or profile directory.
- **`--help` and `--h` work; `-h` does not.** `-h` is parsed as a positional argument and exits `2` as an unknown subcommand. Only long options are recognized.
- **`--dsh` must be a file.** The value goes through `existsSync`, so a bare command name like `dsh` (relying on `PATH`) is rejected with `--dsh 不是存在的文件`; pass an absolute path.
- **The tool never starts DSH.** No instance is launched and no config is dumped; the version comes from `<cli> --version` only.
- **Paths in the bundle are absolute.** `manifest.cwd` and `env.json` record real filesystem paths — check them before publishing if your directory names are sensitive.
- **Console output is Chinese** (`复现包已生成 -> …`, `文件: …`).

## License

MIT
