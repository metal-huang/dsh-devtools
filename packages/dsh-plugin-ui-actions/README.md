# dsh-plugin-ui-actions

English | [简体中文](./README.zh-CN.md)

Plugin-agnostic Playwright actions for driving the DeepSeek Harness (DSH) web UI in tests: launch a browser, get past the onboarding dialog, flip localStorage settings, mock a POST, type a draft, click/wait, measure element geometry, and compare pixel and ARIA goldens.

This is a **pure library** — no `bin`, no CLI. Every action is `async` and takes a Playwright `page` as its **first argument**, except `launchBrowser`, which creates one.

> Part of [**dsh-plugin-toolchain**](https://github.com/metal-huang/dsh-plugin-toolchain) — the 13-package testing, isolated runtime, benchmarking, and quality-gate toolchain for DeepSeek Harness (DSH) plugin authors.

| Stage | Packages |
|---|---|
| **Scaffold & Unit** | [dsh-plugin-scaffold-kit](https://www.npmjs.com/package/dsh-plugin-scaffold-kit) · [dsh-plugin-testkit](https://www.npmjs.com/package/dsh-plugin-testkit) |
| **Isolated E2E & UI** | [dsh-plugin-e2e](https://www.npmjs.com/package/dsh-plugin-e2e) · [dsh-isolated-env](https://www.npmjs.com/package/dsh-isolated-env) · [dsh-llm-mock](https://www.npmjs.com/package/dsh-llm-mock) · **dsh-plugin-ui-actions** *(this package)* · [dsh-session-assert](https://www.npmjs.com/package/dsh-session-assert) |
| **Benchmark & Diagnose** | [dsh-plugin-bench](https://www.npmjs.com/package/dsh-plugin-bench) · [dsh-plugin-compat](https://www.npmjs.com/package/dsh-plugin-compat) · [dsh-plugin-diagnose](https://www.npmjs.com/package/dsh-plugin-diagnose) · [dsh-plugin-repro](https://www.npmjs.com/package/dsh-plugin-repro) |
| **Release & Gate** | [dsh-plugin-publish-check](https://www.npmjs.com/package/dsh-plugin-publish-check) · [dsh-plugin-gate-kit](https://www.npmjs.com/package/dsh-plugin-gate-kit) |

## Install

```bash
npm i -D dsh-plugin-ui-actions
```

- Node >= 22.15.0.
- Dependencies: `playwright-core`, `pngjs`, `pixelmatch`.
- No browsers are bundled. Pass `channel: 'msedge'` to drive system Edge, or install Playwright's bundled Chromium with `npx dsh-plugin-e2e install-browser`.

## Quick start

```js
import {
  launchBrowser,
  dismissOnboarding,
  enableSetting,
  typeDraft,
  clickAttr,
  smoke,
  shot,
} from 'dsh-plugin-ui-actions'

const { browser, context, page } = await launchBrowser({ channel: 'msedge' })
await page.goto('http://127.0.0.1:5173/')

await dismissOnboarding(page) // first-run "preview build" notice, if present
await enableSetting(page, 'my-plugin.enabled', '1') // plugins often store flags in localStorage
await page.reload()

if (!(await smoke('data-my-plugin'))) throw new Error('plugin did not mount')

await typeDraft(page, 'hello from a test')
await clickAttr(page, 'data-my-plugin')
await shot(page, 'artifacts/after-click.png')

await browser.close()
```

## API

All 14 exports. `page` is a Playwright `Page` unless stated otherwise.

| Export | Signature | Returns | Behavior |
|---|---|---|---|
| `launchBrowser` | `launchBrowser(opts = {})` | `Promise<{ browser, context, page }>` | Launches Chromium (or `opts.channel`), opens a context and one page. |
| `dismissOnboarding` | `dismissOnboarding(page)` | `Promise<void>` | Clicks the first button matching `继续` / `Continue` / `Got it` / `知道了` (4 s timeout), then waits 800 ms. No-op when absent. |
| `enableSetting` | `enableSetting(page, key, value)` | `Promise<void>` | `localStorage.setItem(key, String(value))`. |
| `mockPost` | `mockPost(page, pattern, body, status = 200)` | `Promise<void>` | `page.route(pattern)` fulfilling with `JSON.stringify(body)` as `application/json`. |
| `typeDraft` | `typeDraft(page, text)` | `Promise<void>` | Clicks the first `[contenteditable="true"]`, types `text` via the keyboard, waits 600 ms. |
| `clickAttr` | `clickAttr(page, attr)` | `Promise<void>` | Force-clicks the first `[attr]` element, waits 1200 ms. |
| `click` | `click(page, selector, opts = {})` | `Promise<void>` | Clicks the first match, then waits `opts.settleMs` (default 300 ms). |
| `waitFor` | `waitFor(page, selector, timeout = 15000)` | `Promise<void>` | Waits for the first match to reach `state: 'visible'`. |
| `smoke` | `smoke(page, attr)` | `Promise<boolean>` | `true` if `[attr]` matches at least one element — pass the full attribute name (e.g. `'data-my-plugin'`), i.e. proof the plugin actually mounted. |
| `rects` | `rects(page, prevSel, cardSel)` | `Promise<object>` | Geometry of two elements plus their left/width delta and vertical gap. |
| `shot` | `shot(page, filePath)` | `Promise<string>` | Screenshots to `filePath` and returns it. |
| `golden` | `golden(page, name, opts)` | `Promise<object>` | Pixel golden compare with tolerance; `opts.goldenDir` is required. |
| `ariaSnapshot` | `ariaSnapshot(page, sel = 'body')` | `Promise<string>` | `Locator.ariaSnapshot()` for `sel`. |
| `goldenAria` | `goldenAria(page, name, opts)` | `Promise<object>` | Normalized ARIA golden compare with line tolerance; `opts.dir` is required. |

### `launchBrowser` options

| Option | Default | Meaning |
|---|---|---|
| `headless` | `true` | Anything other than `false` keeps it headless. |
| `channel` | none | `'msedge'` (system Edge) or any Playwright channel. `'chromium'` / `'bundled'` are treated as "no channel". |
| `viewport` | `{ width: 1440, height: 900 }` | Context viewport. |

`chromiumSandbox` is always `false`.

### `golden(page, name, opts)`

| Option | Default | Meaning |
|---|---|---|
| `goldenDir` | — | **Required.** Directory for `<name>.png`; created if missing. |
| `sel` | full page | Screenshot only this element. |
| `stabilize` | `true` | Inject `animation/transition: none` and await `document.fonts.ready`. |
| `pixelThreshold` | `0.1` | `pixelmatch` per-pixel color threshold. |
| `maxDiffRatio` | `0.002` | Allowed differing-pixel **ratio** — 0.2% of the image. |

Returns `{ status: 'created', file }` on first run, `{ status: 'match', file, diffPixels, diffRatio }` within tolerance, or `{ status: 'diff', file, diffFile?, diffPixels?, diffRatio?, reason? }` — a `.diff.png` is written next to the golden, and a size mismatch short-circuits to `status: 'diff'` with a `reason`. The tolerance is **inclusive**: at 100×100 (10,000 px) with the default `0.002`, 20 differing pixels is `match` (ratio `0.002`) and 21 is `diff` (ratio `0.0021`) — both verified.

### `goldenAria(page, name, opts)`

| Option | Default | Meaning |
|---|---|---|
| `dir` | — | **Required.** Directory for `<name>.aria.txt`. |
| `sel` | `'body'` | Element to snapshot. |
| `maxDiffLines` | `max(3, ceil(2% of the larger snapshot's line count))` | Allowed differing lines. |

Snapshots are normalized first (trim each line, collapse whitespace, drop empty lines). Returns `{ status: 'created' | 'updated' | 'match' | 'diff', file, diffLines? }`; on `diff` the new snapshot is written to `<name>.aria.diff.txt`. Set `GOLDEN_UPDATE=1` to rewrite the baseline (status `updated`).

`diffLines` is a **multiset difference**, so one changed line counts as **2** (one line missing from the baseline, one extra in the new snapshot). With the default floor of 3, that single edit still passes as `match`; verified alongside a 200-line rewrite, which reported `diffLines: 202` and `status: 'diff'`.

### `rects` return value

`{ found: false, hasPreview, hasCard }` when either selector is missing; otherwise:

```js
{
  found: true,
  preview: { left, top, bottom, width }, // rounded px
  card: { left, top, width },
  leftDiff,       // preview.left - card.left
  widthDiff,      // preview.width - card.width
  gapAboveCard,   // card.top - preview.bottom
}
```

## Notes

- **`page` is always the first argument** — including `click`, `waitFor` and `smoke`. `dsh-plugin-e2e` spec helpers look inconsistent only because they pre-bind `page`: there `click(sel)` / `waitFor(sel)` / `smoke(attr)` / `dismissOnboarding()` are page-bound wrappers, while `enableSetting` / `mockPost` / `typeDraft` / `clickAttr` / `rects` still take `page` from the spec. This package itself never hides `page`.
- **Waits are baked in**: `typeDraft` 600 ms, `clickAttr` 1200 ms, `click` 300 ms (`settleMs`), `dismissOnboarding` 800 ms. Do not assert on DOM state immediately after a click; raise `settleMs` if your plugin debounces.
- **`goldenDir` / `dir` are effectively required**: `mkdir(undefined)` throws `TypeError: The "path" argument must be of type string...` before any comparison happens, so you get a confusing error rather than a golden file. `dsh-plugin-e2e` always supplies them.
- `golden` compares pixels, not bytes — a 0.2% tolerance absorbs cross-machine font and anti-aliasing jitter. `goldenAria` compares text lines, so it survives layout shifts but not content changes.
- `ariaSnapshot` throws `ariaSnapshot 不可用（需较新 Playwright）` when the installed Playwright lacks `Locator.ariaSnapshot`.
- `enableSetting` writes a string; call it before the reload/`goto` that your plugin reads the flag on.
- `dsh-plugin-e2e/browser` re-exports this package verbatim, so existing `dsh-plugin-e2e/browser` imports keep working.

## License

MIT
