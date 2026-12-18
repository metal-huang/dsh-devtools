# dsh-plugin-publish-check

English | [简体中文](./README.zh-CN.md)

Publish-readiness check for a plugin package: metadata, entry targets that actually exist, and — with `--pack` — whether those entry targets really make it into the tarball.

> Part of [**dsh-plugin-toolchain**](https://github.com/metal-huang/dsh-plugin-toolchain) — the 13-package testing, isolated runtime, benchmarking, and quality-gate toolchain for DeepSeek Harness (DSH) plugin authors.

| Stage | Packages |
|---|---|
| **Scaffold & Unit** | [dsh-plugin-scaffold-kit](https://www.npmjs.com/package/dsh-plugin-scaffold-kit) · [dsh-plugin-testkit](https://www.npmjs.com/package/dsh-plugin-testkit) |
| **Isolated E2E & UI** | [dsh-plugin-e2e](https://www.npmjs.com/package/dsh-plugin-e2e) · [dsh-isolated-env](https://www.npmjs.com/package/dsh-isolated-env) · [dsh-llm-mock](https://www.npmjs.com/package/dsh-llm-mock) · [dsh-plugin-ui-actions](https://www.npmjs.com/package/dsh-plugin-ui-actions) · [dsh-session-assert](https://www.npmjs.com/package/dsh-session-assert) |
| **Benchmark & Diagnose** | [dsh-plugin-bench](https://www.npmjs.com/package/dsh-plugin-bench) · [dsh-plugin-compat](https://www.npmjs.com/package/dsh-plugin-compat) · [dsh-plugin-diagnose](https://www.npmjs.com/package/dsh-plugin-diagnose) · [dsh-plugin-repro](https://www.npmjs.com/package/dsh-plugin-repro) |
| **Release & Gate** | **dsh-plugin-publish-check** *(this package)* · [dsh-plugin-gate-kit](https://www.npmjs.com/package/dsh-plugin-gate-kit) |

## Install

```bash
npm i -D dsh-plugin-publish-check
```

## Quick start

```bash
# human-readable
npx dsh-plugin-publish-check check --dir packages/my-plugin

# machine-readable
npx dsh-plugin-publish-check check --dir packages/my-plugin --json

# also verify the npm tarball actually contains the entry points
npx dsh-plugin-publish-check check --dir packages/my-plugin --pack
```

Sample output:

```text
release check: packages/my-plugin
  ✓ name  my-plugin
  ✓ version  0.1.0
  ✓ private  不是 private
  ✓ license  MIT
  ✓ repository  git+https://github.com/you/repo.git
  ✓ description
  ✓ main  ./index.js
  ✓ exports/./client  ./client.js
  ✓ files: index.js
  ✓ dsh.bundle
  ✓ dsh.bundle.patch  ./cordis.patch.yml
  ✓ client 产物 client.js
  ✓ 运行时 dependencies  无
  ✓ npm pack --dry-run  可打包，6 个文件
  ✓ tarball 含入口文件  exports/bin/main/types 均被打包

=== ✓ 通过 ===
```

Each line is one check: `✓` ok, `⚠` warning, `✗` error. Errors carry a `→ fix` hint. (The tool's own output is in Chinese.)

## Usage / API

### CLI

| Command | What it does |
|---|---|
| `check --dir <dir>` | Run the checks against `<dir>` |

`check` is **required** — omitting it is a usage error (exit `2`).

### Options

| Option | Default | Meaning |
|---|---|---|
| `--dir <dir>` | `.` | Package directory to inspect. Must be a **separate token**: `--dir path`, not `--dir=path` |
| `--json` | off | Print the full `{ dir, checks, errors, warnings }` object |
| `--pack` | off | Also run `npm pack --dry-run --json` and verify entry targets landed in the tarball |
| `--help`, `-h` | — | Print usage and exit `0` |

### Exit codes

| Code | Meaning |
|---|---|
| `0` | No errors (warnings allowed) |
| `1` | At least one error |
| `2` | Usage error: missing/unknown subcommand, `--dir` missing its value |

### Programmatic API

```js
import { checkPublish, entriesMissingFromTarball, expandGlob } from 'dsh-plugin-publish-check'

const r = checkPublish('packages/my-plugin', { pack: true })
```

| Export | Signature | Returns |
|---|---|---|
| `checkPublish` | `checkPublish(dir, { pack = false })` | `{ dir, checks, errors, warnings }` |
| `entriesMissingFromTarball` | `entriesMissingFromTarball(targets, packedPaths, dir?)` | `[[label, missingPath], …]` |
| `expandGlob` | `expandGlob(dir, pattern)` | Relative paths (forward slashes) matching the pattern |

`checks` is an array of `{ status, name, detail, fix }` where `status` is `'ok' | 'warn' | 'error'`. `errors` and `warnings` are arrays of check **names** only.

## What gets checked

### package.json metadata

| Check | Result |
|---|---|
| `name` | error if missing |
| `version` | error if missing; **warn** if it is exactly `0.0.0` |
| `private` | error if `true` (npm refuses to publish it) |
| `license` | ok if the `license` field exists **or** a `LICENSE` / `LICENSE.md` / `LICENSE.txt` file exists; warn otherwise |
| `repository` | warn if missing; **warn if it still looks like a placeholder** (`<…>`, `your-org`, `example.com`) |
| `description` | warn if missing |

### Entry targets actually exist

These fields are collected and each target is resolved on disk:

- `main` (string)
- `types` (string)
- `bin` — string, or every value of the object form
- `exports` — walked recursively; only string values whose target looks like a source file (`*.js`, `*.mjs`, `*.cjs`, `*.json`, `*.d.ts`, `*.ts`) or contains `*` are collected

For a literal path: ok if it exists, **error** if not. For a wildcard path: expanded against the directory; ok with a match count, **error** if the glob matches nothing (`检查 glob 路径 / 先 build`).

### Cross-platform `bin` contract

For every `.js` / `.mjs` / `.cjs` command target, two additional **errors** are checked without network access:

- the path must **not** start with `./` — npm can classify `./bin/x.mjs` as invalid and remove the command while publishing;
- the first line must be exactly `#!/usr/bin/env node` — on POSIX, `npx` executes the bin symlink directly, so a JavaScript file without a shebang is interpreted as a shell script.

This catches failures that a disk-existence check and a successful tarball alone cannot detect.

### `files` entries

Every non-wildcard entry must exist on disk; a missing one is a **warning** (delete the entry or add the directory). Wildcard entries are skipped here.

### DSH bundle

| Check | Result |
|---|---|
| `dsh.bundle` present | ok; the package is treated as a DSH plugin |
| `dsh.bundle.patch` | if it is a string, the file must exist — error otherwise |
| client artifact | if `dsh.client` or `exports['./client']` is set: pass when the artifact exists at the path declared by `exports['./client']` (a string, an array of supported entries, or `default` / `import` / `require` / `node` condition objects; other conditions are not resolved); otherwise fall back to a root `client.js` (whether the declared path is missing or no path is declared); only when neither exists is it an error (`UI 不显示`), with the detail pointing at the declared path (or `client.js`) |

**No `dsh.bundle` means "library / tooling package", not a broken plugin.** In that case the bundle checks are skipped and a `包类型 非 DSH 插件包` ok line is recorded instead — no false positives.

### Runtime dependencies

- Plugin package (has `dsh.bundle`) with any `dependencies`: **warning** — confirm they are installable, or bundle them at build time.
- Library/tooling package: dependencies are reported as normal.

### `--pack`: does the tarball actually contain the entry points?

This is the check that catches a real publish blind spot: everything on disk can look fine while `files` silently excludes the entry point, so the published package is unusable.

With `--pack` the tool runs `npm pack --dry-run --json` in the package directory and:

1. reports whether packing succeeded and how many files it produced;
2. compares the collected `main` / `types` / `bin` / `exports` targets against the packed file list, **expanding wildcard exports** to their concrete matches first;
3. emits one **error per missing target** (`tarball 缺少 <label>`), with the hint to add the file to `files` or fix the entry field.

Example — `files: ["dist/"]` while `main` points at `src/index.mjs`:

```text
  ✓ main  ./src/index.mjs
  ✓ npm pack --dry-run  可打包，4 个文件
  ✗ tarball 缺少 main  src/index.mjs   → 把该文件纳入 files（或修正 exports/bin/main/types）
  ✗ tarball 缺少 exports/.  src/index.mjs   → …
```

Without `--pack` that defect is invisible. Use `--pack` in CI before publishing.

## Notes

- Requires a working `npm` on `PATH` for `--pack`; the check shells out with `shell: true`.
- `--pack` only does a **dry run** — nothing is written to the registry and no tarball is kept.
- Both `--dir` and `--pack` are read positionally from `argv`; `--dir=value` is not recognised and silently falls back to the current directory. Always pass `--dir <dir>` as two tokens.
- Warnings never fail the build. If you need a strict gate, check `errors.length` via the API or parse `--json`.
- A missing `package.json` produces a single `package.json` error and stops early.

## License

MIT
