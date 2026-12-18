# dsh-plugin-e2e

English | [简体中文](./README.zh-CN.md)

Plugin-agnostic end-to-end testing for DSH plugins. One engine orchestrates **isolated `dsh web` + scripted mock model + Playwright browser + perception**; your plugin repo only supplies an `e2e.config.mjs` and a spec.

> Part of [**dsh-plugin-toolchain**](https://github.com/metal-huang/dsh-plugin-toolchain) — the 13-package testing, isolated runtime, benchmarking, and quality-gate toolchain for DeepSeek Harness (DSH) plugin authors.

| Stage | Packages |
|---|---|
| **Scaffold & Unit** | [dsh-plugin-scaffold-kit](https://www.npmjs.com/package/dsh-plugin-scaffold-kit) · [dsh-plugin-testkit](https://www.npmjs.com/package/dsh-plugin-testkit) |
| **Isolated E2E & UI** | **dsh-plugin-e2e** *(this package)* · [dsh-isolated-env](https://www.npmjs.com/package/dsh-isolated-env) · [dsh-llm-mock](https://www.npmjs.com/package/dsh-llm-mock) · [dsh-plugin-ui-actions](https://www.npmjs.com/package/dsh-plugin-ui-actions) · [dsh-session-assert](https://www.npmjs.com/package/dsh-session-assert) |
| **Benchmark & Diagnose** | [dsh-plugin-bench](https://www.npmjs.com/package/dsh-plugin-bench) · [dsh-plugin-compat](https://www.npmjs.com/package/dsh-plugin-compat) · [dsh-plugin-diagnose](https://www.npmjs.com/package/dsh-plugin-diagnose) · [dsh-plugin-repro](https://www.npmjs.com/package/dsh-plugin-repro) |
| **Release & Gate** | [dsh-plugin-publish-check](https://www.npmjs.com/package/dsh-plugin-publish-check) · [dsh-plugin-gate-kit](https://www.npmjs.com/package/dsh-plugin-gate-kit) |

```bash
npm i -D dsh-plugin-e2e
npx dsh-plugin-e2e install-browser   # one-time: bundled Chromium (or use channel:'msedge')
npx dsh-plugin-e2e init              # generate e2e.config.mjs + e2e/e2e.spec.mjs
npx dsh-plugin-e2e run               # reads ./e2e.config.mjs
```

## Commands

| Command | What it does |
|---|---|
| `run --config <file>` | Run the spec. Options: `--channel msedge\|chromium`, `--plugin <dir>`, `--spec <file>`, `--json`, `--keep-home`, `--keep-on-failure`, `--max-parallel N`, `--no-sweep` |
| `install-browser` | Install Playwright Chromium (uses `playwright-core`'s CLI; no extra `playwright` package) |
| `init --dir <dir>` | Generate `e2e.config.mjs` + `e2e/e2e.spec.mjs` skeleton |
| `mock-server` | Start the bundled OpenAI-compatible mock server |
| `print-skill` | Print the bundled author skill |
| `install-skill --dir <dir>` | Copy the skill into your project |

Exit codes: `0` = PASS, `1` = FAIL, `2` = usage error.

## `e2e.config.mjs`

```js
export default {
  plugin: '.',                       // target plugin dir (has package.json + dsh.bundle)
  spec: 'e2e/preview-dock.spec.mjs',
  out: '.tmp/e2e',                   // screenshots / trace / events
  channel: 'chromium',               // 'chromium' (bundled, needs install-browser; default) | 'msedge' (system Edge)
  // lane: 'browser',                // 'browser' (default) | 'http' | 'stdio' | 'desktop'
  // trace: 'on-failure',            // 'always' | 'off'
  // failOnPageError: false,         // true: pageerror / console.error fails the run
  // dshCli: 'C:/path/to/dsh.cmd',   // default: DSH_CLI, else dsh/dsh.cmd on PATH
  // home: '/abs/path',              // explicit DSH_HOME; registered and skipped by this library's sweep
  // maxParallel: 4,                 // concurrency slots; 0 = unlimited (default: CPU-derived 2–8)
  // keepHome: false,                // keep the self-created temp home (debugging)
  // keepOnFailure: false,           // keep the instance on failure, URL in summary.url
}
```

### All config fields

| Field | Default | Meaning |
|---|---|---|
| `plugin` | **required** | Target plugin directory |
| `spec` | `e2e/spec.mjs` | Spec file |
| `out` | `.tmp/e2e` | Where screenshots / trace / events go |
| `lane` | `'browser'` | `browser` / `http` / `stdio` / `desktop` |
| `channel` | `chromium` | `chromium` (bundled, needs `install-browser`) / `chrome` (system Chrome, used by GitHub CI) / `msedge` (system Edge) |
| `headless` | `true` | Recommended explicit `true`: a visible browser burns CPU and steals focus |
| `trace` | `'on-failure'` | `always` / `off` |
| `failOnPageError` | `false` | `true` fails on pageerror / console.error |
| `dshCli` | `DSH_CLI` or PATH | dsh executable |
| `home` | self-created temp dir | Explicit `DSH_HOME`; registered and skipped by this library's cleanup |
| `maxParallel` | CPU-derived | Concurrency slots, `0` = unlimited |
| `keepHome` | `false` | Keep the **self-created** temp home |
| `keepOnFailure` | `false` | Keep the instance on failure and register its home for later sweep protection |
| `mock` | started by default in `browser` | `{ sequence, successText, toolName, toolArguments }`; the `browser` lane starts the bundled `dsh-llm-mock` with these (also used by `http`/`stdio`). Set `false` to disable the mock in the `browser` lane (dead port: composer unlocked only) |
| `desktopExe` | `DSH_DESKTOP_EXE` | Packaged DSH executable for the `desktop` lane |

## ⚠️ Temp directories and cleanup (this deletes files — read this)

`run` creates a temp `DSH_HOME` and **auto-cleans leftovers when it finishes**:

| Situation | Behavior |
|---|---|
| No `home` (self-created temp dir) | **Deleted** after the run (success or failure) |
| No `home` + `keepHome: true` | Kept |
| Failed + `keepOnFailure: true` | Kept and registered for manual inspection |
| **`home` set (or env `DSH_E2E_HOME`)** | Skipped by this library's cleanup/sweep and registered across processes |

Auto-cleanup only targets leftovers **older than this run**, and only its own prefixes (`dsh-isolated-env-` / `dsh-e2e-stdio-`); DSH's own `dsh-acl-*` etc. are outside that candidate set. With `DSH_E2E_DRY_RUN=1`, the CLI reports the `wouldRemove` plan without deleting or claiming bytes were freed. Turn auto-cleanup off:

```bash
npx dsh-plugin-e2e run --no-sweep          # this run only
DSH_E2E_NO_SWEEP=1 npx dsh-plugin-e2e run  # via env
```

Manual inspection / cleanup:

```bash
npx dsh-isolated-env clean --dry-run   # preview what would be removed
npx dsh-isolated-env clean             # actually remove
npx dsh-isolated-env slots             # show concurrency slot usage
```

## Concurrency control

Repeated or parallel runs can saturate the machine (CPU spikes). `run` goes through a **machine-wide N-slot semaphore** (`%TEMP%/dsh-e2e-slots/`, effective across processes and worktrees):

```bash
npx dsh-plugin-e2e run --max-parallel 5    # explicit capacity
DSH_E2E_MAX_PARALLEL=3 npx dsh-plugin-e2e run
npx dsh-plugin-e2e run --max-parallel 0    # 0 = unlimited (use with care)
```

When full it queues (default 600 s timeout); slots held by dead processes are reclaimed automatically, and a wait can still end with an explicit timeout error.

## Writing a spec

The CLI injects the context; just `export default async function` — no imports needed:

```js
export default async function ({ page, h, expect, expectClose }) {
  await h.enableSetting(page, 'myplugin.someFlag', '1')
  await h.mockPost(page, '**/myplugin/api', { ok: true, text: '...' })
  await h.typeDraft(page, 'draft text')
  await h.clickAttr(page, 'data-myplugin-btn')
  const g = await h.rects(page, '.my-preview', '[data-composer-card]')
  expectClose(g.widthDiff, 0, 2, 'preview width should match the composer card')
  await h.shot('result')                    // h.shot(name) -> out/result.png
}
```

> `import { defineSpec } from 'dsh-plugin-e2e'` also works (identity function, purely for readability).

In the `browser` lane the context also carries `mock` — the real `dsh-llm-mock` instance (`{ url, port, requests, close }`), or `null` when `mock: false`. Type text with `h.typeDraft(page, text)`, send with `page.keyboard.press('Enter')`, then assert on `mock.requests` and the rendered reply.

### `h` helpers

`enableSetting` / `mockPost` / `typeDraft` / `clickAttr` / `click(sel)` / `waitFor(sel)` / `smoke(attr)` / `rects` / `shot(name)` / `golden(name)` / `aria(name)` / `dismissOnboarding`

- `http` lane: `h.post(path, body)` / `h.get(path)`
- `stdio` lane: `h.prompt(text)` → `{ turnEnd, events, mockRequests }`; `h.readLog(sessionId)`

Note the argument shapes: `enableSetting(page, key, value)`, `mockPost(page, pattern, body, status)`, `typeDraft(page, text)`, `clickAttr(page, attr)`, `rects(page, prevSel, cardSel)` take `page` as the first argument. `click(sel)`, `waitFor(sel)` and `smoke(attr)` are **pre-bound** to the page here (the underlying `dsh-plugin-ui-actions` functions do take `page` first; `h` just saves you from passing it).

## Lanes

| Lane | What it does |
|---|---|
| `browser` (default) | Real Playwright GUI driven by a real scripted `dsh-llm-mock` (started by default); includes `golden` pixel comparison (**tolerance-based**: 0.2% by default + stabilization) and `aria` snapshot assertions |
| `http` | Headless: bundled mock as the model, POST directly to the plugin's host routes (no browser, sub-second) |
| `stdio` | Shipped `sdk` profile driven over stdio JSON-RPC; evidence from the event stream and on-disk session logs |
| `desktop` (experimental) | Playwright `_electron` launches a packaged DSH desktop; needs `desktopExe` + an isolated home with the plugin installed |

## Perception artifacts (`out/`)

`events.json`, `summary.json` (lane / failed / url / pageErrors / consoleErrors), per-step `*.png`, and `trace.zip` on failure.

## Requirements

- A DSH runtime: set `DSH_CLI` (Windows desktop builds usually live at `...\resources\runtime\cli\bin\dsh.cmd`).
- **Node >= 22.15.0** (the stdio lane decodes session logs via `node:zlib`'s zstd API, added in v22.15 / v23.8).
- Linux: install `@deepseek-ai/dsh@<pinned>`, the Chromium system libraries, and `fonts-noto-cjk` (otherwise Chinese screenshots render as tofu blocks).

## Boundaries

Does not vendor the harness, does not depend on the DSH source tree, dev-dependency only. Each run gets its own `DSH_HOME` + random port, so projects and parallel runs don't interfere. The `browser` lane starts a real scripted `dsh-llm-mock` by default (configurable via `mock`), so the model actually replies; set `mock: false` to fall back to the dead-port mock that only unlocks the composer.

## License

MIT
