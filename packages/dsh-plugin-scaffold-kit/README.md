# dsh-plugin-scaffold-kit

English | [简体中文](./README.zh-CN.md)

Scaffold a new **DSH 0.3 plugin** repository in one command with 3 templates (`host-tool`, `ui-panel`, `fullstack`): bundle manifest, `cordis.patch.yml`, Host/Client halves (zero internal UI primitives, `--dsw-alias-*` tokens, `locale/*.json`, `icon.svg`), passing `node:test` unit tests, build script, optional E2E config, and gate preflight.

> Recommended entrypoint for end users: `npx dsh-plugin-toolchain create <name> --template host-tool|ui-panel|fullstack`. Use `dsh-plugin-scaffold-kit` directly when you only want the standalone template generator.

> Part of [**dsh-plugin-toolchain**](https://github.com/metal-huang/dsh-plugin-toolchain) — the 13-package testing, isolated runtime, benchmarking, and quality-gate toolchain for DeepSeek Harness (DSH) plugin authors.

| Stage | Packages |
|---|---|
| **Scaffold & Unit** | **dsh-plugin-scaffold-kit** *(this package)* · [dsh-plugin-testkit](https://www.npmjs.com/package/dsh-plugin-testkit) |
| **Isolated E2E & UI** | [dsh-plugin-e2e](https://www.npmjs.com/package/dsh-plugin-e2e) · [dsh-isolated-env](https://www.npmjs.com/package/dsh-isolated-env) · [dsh-llm-mock](https://www.npmjs.com/package/dsh-llm-mock) · [dsh-plugin-ui-actions](https://www.npmjs.com/package/dsh-plugin-ui-actions) · [dsh-session-assert](https://www.npmjs.com/package/dsh-session-assert) |
| **Benchmark & Diagnose** | [dsh-plugin-bench](https://www.npmjs.com/package/dsh-plugin-bench) · [dsh-plugin-compat](https://www.npmjs.com/package/dsh-plugin-compat) · [dsh-plugin-diagnose](https://www.npmjs.com/package/dsh-plugin-diagnose) · [dsh-plugin-repro](https://www.npmjs.com/package/dsh-plugin-repro) |
| **Release & Gate** | [dsh-plugin-publish-check](https://www.npmjs.com/package/dsh-plugin-publish-check) · [dsh-plugin-gate-kit](https://www.npmjs.com/package/dsh-plugin-gate-kit) |

## Install

```bash
npm i -D dsh-plugin-scaffold-kit
# or run it without installing
npx dsh-plugin-scaffold-kit init --dir ./my-plugin --name dsh-my-plugin
```

- Node `>= 22.15.0`, DSH `>= 0.2.2-rc.5` (see `engines` in `package.json`).
- Runtime dependency: `dsh-plugin-gate-kit`, used to render the generated gate preflight script.

## Quick start

```bash
npx dsh-plugin-scaffold-kit init --dir ./my-plugin --name dsh-my-plugin
cd my-plugin
npm install && npm run build
```

Real output:

```text
scaffold 完成 -> /home/me/my-plugin  (bundleId=my-plugin)
写入: package.json, index.js, cordis.patch.yml, src/client.js, build.mjs, .gitignore, README.md, e2e.config.mjs, e2e/smoke.spec.mjs, gate/preflight.mjs

下一步：
  cd /home/me/my-plugin
  npm install && npm run build      # 生成 client.js
  npx dsh-plugin-publish-check check --dir .   # 发布体检
  npx dsh-plugin-e2e run                # 跑 e2e（需先 install-browser）
```

`npm run build` turns `src/client.js` into `client.js` at the package root, which is what the DSH client loader actually loads.

## Usage

```bash
dsh-plugin-scaffold-kit init [--dir <targetDir>] [--name <pkgName>] [--template host-tool|ui-panel|fullstack] [--id <bundleId>] [--slot <slotName>] [--force]
dsh-plugin-scaffold-kit --help
```

`init` is the default subcommand, so `dsh-plugin-scaffold-kit --name dsh-x` also scaffolds (into the current directory).

### Templates (`--template`)

| Template | Contents |
|---|---|
| `host-tool` *(default)* | Host Cordis service + registered Agent tool + `node:test` unit test (no client bundle overhead). |
| `ui-panel` | Host + Web Client slot (`--dsw-alias-*` theme tokens, zero internal primitives), `locale/{en,zh}.json`, `icon.svg`, pre-rendered `client.js`, `build.mjs`, and `node:test` test. |
| `fullstack` | Shared core service exposed via both an Agent tool and an official `ctx.connection.fetch.register` HTTP route + Web Client panel ("One operation, two callers"), `locale/{en,zh}.json`, `icon.svg`, and `node:test` tests. |

> Note: When called without `--template` via legacy `initScaffold(...)` / `scaffoldFiles(...)`, `ui-panel` compatibility mode is preserved.

## Options

| Option | Default | Meaning |
|---|---|---|
| `--dir <dir>` | `.` | Target directory. Created (with parents) if missing. |
| `--name <pkgName>` | `@local/my-plugin` | Package name written into `package.json`, the `cordis.patch.yml` entry and the generated README title. |
| `--template <tpl>` | `host-tool` | Template kind: `host-tool`, `ui-panel`, or `fullstack`. |
| `--id <bundleId>` | derived from `--name` | Bundle id used for the patch row id and the client module id. Derived by taking the segment after the last `/` and replacing every character outside `[A-Za-z0-9_-]` with `-` (`@local/my-plugin` → `my-plugin`). |
| `--slot <slotName>` | `conversation.composer.dock` | Slot the client half registers into. |
| `--force` | off | Overwrite files that already exist. See [What `--force` actually does](#what---force-actually-does). |
| `--help`, `-h`, `help` | — | Print usage, exit `0`. |

## What gets generated

Ten files, all created with `mkdirSync(..., { recursive: true })` for their parent directories:

| File | Contents |
|---|---|
| `package.json` | `name`, `version: "0.1.0"`, `private: true`, `license: "MIT"`, `type: "module"`, `exports: { ".": "./index.js", "./client": "./client.js" }`, `files: ["index.js", "client.js", "cordis.patch.yml"]`, `scripts.build: "node build.mjs"`, and `dsh: { bundle: { patch: "./cordis.patch.yml" }, client: { platform: "web", immediately: true, inject: ["@deepseek-ai/dsh-client-ui-conversation"] } }`. |
| `index.js` | Host half: a one-line `export function apply() {}` with a comment that the client module owns rendering. |
| `cordis.patch.yml` | `- insert:` with one row: `id: <bundleId>`, `name: '<pkgName>'`. |
| `src/client.js` | Client half: `window.__ModuleLoader__.load({ id, factory(require) { … } })`, `require('react')`, a `Decoration` component rendering a 48×48 SVG circle, and an `apply(ctx)` that does `ctx.slots.inject('<slot>', () => ctx.slots.register({ name: '<slot>', id, order: 5 }, Decoration))`. |
| `build.mjs` | No bundler: reads `src/client.js`, writes `client.js` at the package root prefixed with `// GENERATED from src/client.js by build.mjs — do not edit.` |
| `.gitignore` | `node_modules/`, `.tmp/`, `client.js`, `*.log`. |
| `README.md` | A Chinese README for the new plugin: dev flow (`npm install` / `npm run build`), where each half lives, optional e2e and gate sections. |
| `e2e.config.mjs` | `{ plugin: '.', spec: 'e2e/smoke.spec.mjs', out: '.tmp/e2e', channel: 'chromium' }`. |
| `e2e/smoke.spec.mjs` | Real browser-mock loop: asserts `mock` is present, types a draft with `h.typeDraft`, sends with `page.keyboard.press('Enter')`, waits for the mock's default `successText` (`已按指令完成。`) to render, then asserts `mock.requests.length >= 1`. Replace with real assertions for your plugin. |
| `gate/preflight.mjs` | Exports `checkNative(dir)`: scans `node_modules` (including `@scope/` children) for `*-<os>-<arch>` native packages built for a different OS and returns their names. Run directly, it prints `[preflight] ok (<platform>)` or the offending names and exits `1`. |

The generated `package.json` deliberately has **no** `repository`, `bin` or `publishConfig` — it is `private: true`, so add publishing metadata yourself when you decide to ship.

## API

| Export | Signature | Returns |
|---|---|---|
| `renderTemplate` | `({ template = 'host-tool', name, id, slot, e2eConfigName = 'dsh-e2e.config.mjs', includeE2e = false })` | `{ template, name, bundleId, slot, hasClient, files }` — renders one of the 3 DSH 0.3 templates in memory without touching disk. |
| `SCAFFOLD_TEMPLATES` | `readonly ['host-tool', 'ui-panel', 'fullstack']` | Supported template names. |
| `initScaffold` | `({ dir = '.', name = '@local/my-plugin', template, id, slot = 'conversation.composer.dock', force = false } = {})` | `{ target, bundleId, template, written, skipped }` — absolute target path, resolved bundle id, and file lists. Throws when `package.json` exists and `force` is false. |
| `scaffoldFiles` | `({ name, id, slot, template })` | `Record<relativePath, fileContents>` — generated files as strings without touching disk. |

```js
import { initScaffold, scaffoldFiles } from 'dsh-plugin-scaffold-kit'

const r = initScaffold({ dir: './my-plugin', name: 'dsh-my-plugin' })
console.log(r.target, r.bundleId, r.written)

// or just look at what would be written
const files = scaffoldFiles({ name: 'dsh-x', id: 'x', slot: 'conversation.composer.dock' })
console.log(Object.keys(files))
```

## What `--force` actually does

`--force` is **all-or-nothing per run, and there are two separate checks**:

1. **`package.json` gate.** If `<dir>/package.json` exists and `--force` is not passed, the whole run aborts before writing anything: `目标已存在 package.json：…（用 --force 覆盖）`, exit `1`. This is the only case where a scaffold refuses to proceed.
2. **Per-file skip.** For every other generated file, an existing file is **skipped** (listed in `skipped`) rather than overwritten, and the run still exits `0`.

So without `--force`, scaffolding into a directory that already has, say, an `index.js` produces a **partial** scaffold: `package.json` and the rest are written, `index.js` is left untouched and reported as `跳过(已存在): index.js`. With `--force`, every generated file is overwritten — including hand-edited ones — and `skipped` is empty.

## Exit codes

| Code | When |
|---|---|
| `0` | Scaffold written (files may have been skipped — check the `跳过(已存在)` line). |
| `1` | `package.json` already exists and `--force` was not passed, or an unexpected error was thrown. |
| `2` | Unknown subcommand, or an unknown option — any `-…` argument outside `--dir` / `--name` / `--id` / `--slot` / `--force` (`--help` / `-h` are handled earlier and exit `0`). |

## Notes

- **Missing option values are not validated.** `--dir` with nothing after it falls back to `--dir`'s default (the current directory) and exits `0`; the same applies to `--name` and `--slot`. Worse, if the next argument is another flag it is **consumed as the value**: `init --dir --force --name x` creates a directory literally named `--force`. Always pass values explicitly.
- **`--help` wins over anything.** If `--help` or `-h` appears anywhere, or `help` is the first word, usage is printed and the exit code is `0` — even alongside unknown flags. `init help` is *not* a help request: `help` becomes an ignored positional and the scaffold runs normally.
- **No `--opt=value` form.** `--dir=./x` is rejected as an unknown option (exit `2`); write `--dir ./x`.
- **Positional arguments after `init` are ignored.** `init whatever --name dsh-x` scaffolds into `.` and never mentions `whatever` — the extra word is not validated.
- **The generated `client.js` is a placeholder.** It renders a blue circle purely so you can confirm the plugin loads and the slot renders; replace the `Decoration` component and the slot name with your real UI.
- **`client.js` is gitignored on purpose.** `build.mjs` regenerates it from `src/client.js`; edit the source, not the artifact.
- **The generated README is in Chinese.** Only that file's language is fixed by the template; rename or rewrite it freely.
- **It does not install anything.** No `npm install`, no git init, no profile wiring — the "next steps" block it prints is guidance only.

## License

MIT
