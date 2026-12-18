# dsh-plugin-ui-actions

[English](./README.md) | 简体中文

驱动 DeepSeek Harness（DSH）Web UI 的**插件无关** Playwright 动作库：起浏览器、关首启引导弹窗、写 localStorage 开关、拦 POST 请求做 mock、键入草稿、点击/等待、量元素几何、像素金标准与 aria 金标准比对。

这是**纯库**——没有 `bin`，没有 CLI。除 `launchBrowser` 自己造 `page` 外，其余每个动作都是 `async`，且**首参固定是 Playwright 的 `page`**。

> 属于 [**dsh-plugin-toolchain**](https://github.com/metal-huang/dsh-plugin-toolchain) —— 面向 DeepSeek Harness（DSH）插件作者的 13 包测试、隔离运行环境、性能基准与质量门禁工具链。

| 阶段 | 工具包 |
|---|---|
| **脚手架与单测** | [dsh-plugin-scaffold-kit](https://www.npmjs.com/package/dsh-plugin-scaffold-kit) · [dsh-plugin-testkit](https://www.npmjs.com/package/dsh-plugin-testkit) |
| **隔离环境与 E2E** | [dsh-plugin-e2e](https://www.npmjs.com/package/dsh-plugin-e2e) · [dsh-isolated-env](https://www.npmjs.com/package/dsh-isolated-env) · [dsh-llm-mock](https://www.npmjs.com/package/dsh-llm-mock) · **dsh-plugin-ui-actions**（当前包） · [dsh-session-assert](https://www.npmjs.com/package/dsh-session-assert) |
| **基准与诊断** | [dsh-plugin-bench](https://www.npmjs.com/package/dsh-plugin-bench) · [dsh-plugin-compat](https://www.npmjs.com/package/dsh-plugin-compat) · [dsh-plugin-diagnose](https://www.npmjs.com/package/dsh-plugin-diagnose) · [dsh-plugin-repro](https://www.npmjs.com/package/dsh-plugin-repro) |
| **发布与门禁** | [dsh-plugin-publish-check](https://www.npmjs.com/package/dsh-plugin-publish-check) · [dsh-plugin-gate-kit](https://www.npmjs.com/package/dsh-plugin-gate-kit) |

## 安装

```bash
npm i -D dsh-plugin-ui-actions
```

- Node >= 22.15.0。
- 依赖：`playwright-core`、`pngjs`、`pixelmatch`。
- 不带浏览器。传 `channel: 'msedge'` 用系统 Edge，或用 `npx dsh-plugin-e2e install-browser` 装 Playwright 自带的 Chromium。

## 快速开始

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

await dismissOnboarding(page) // 首启的「预览版说明」弹窗，没有就跳过
await enableSetting(page, 'my-plugin.enabled', '1') // 插件开关多以 localStorage 存
await page.reload()

if (!(await smoke('data-my-plugin'))) throw new Error('插件没挂上')

await typeDraft(page, 'hello from a test')
await clickAttr(page, 'data-my-plugin')
await shot(page, 'artifacts/after-click.png')

await browser.close()
```

## API

共 14 个导出。除特别说明外，`page` 都是 Playwright 的 `Page`。

| 导出 | 签名 | 返回 | 行为 |
|---|---|---|---|
| `launchBrowser` | `launchBrowser(opts = {})` | `Promise<{ browser, context, page }>` | 启动 Chromium（或 `opts.channel`），建一个 context 和一个 page。 |
| `dismissOnboarding` | `dismissOnboarding(page)` | `Promise<void>` | 点第一个文案匹配 `继续` / `Continue` / `Got it` / `知道了` 的按钮（4 秒超时），再等 800 ms。没有就跳过。 |
| `enableSetting` | `enableSetting(page, key, value)` | `Promise<void>` | `localStorage.setItem(key, String(value))`。 |
| `mockPost` | `mockPost(page, pattern, body, status = 200)` | `Promise<void>` | 用 `page.route(pattern)` 拦截，返回 `JSON.stringify(body)`，`content-type` 为 `application/json`。 |
| `typeDraft` | `typeDraft(page, text)` | `Promise<void>` | 点第一个 `[contenteditable="true"]`，键盘输入 `text`，等 600 ms。 |
| `clickAttr` | `clickAttr(page, attr)` | `Promise<void>` | 强制点第一个带 `[attr]` 的元素，等 1200 ms。 |
| `click` | `click(page, selector, opts = {})` | `Promise<void>` | 点第一个匹配项，再等 `opts.settleMs`（默认 300 ms）。 |
| `waitFor` | `waitFor(page, selector, timeout = 15000)` | `Promise<void>` | 等第一个匹配项到 `state: 'visible'`。 |
| `smoke` | `smoke(page, attr)` | `Promise<boolean>` | `[attr]` 至少匹配到一个元素时为 `true`——`attr` 要传完整属性名（如 `'data-my-plugin'`），即插件真的挂上了的证据。 |
| `rects` | `rects(page, prevSel, cardSel)` | `Promise<object>` | 两个元素的几何，外加左右/宽度差与垂直间距。 |
| `shot` | `shot(page, filePath)` | `Promise<string>` | 截图到 `filePath` 并原样返回该路径。 |
| `golden` | `golden(page, name, opts)` | `Promise<object>` | 像素金标准比对（带容差）；`opts.goldenDir` 必填。 |
| `ariaSnapshot` | `ariaSnapshot(page, sel = 'body')` | `Promise<string>` | 对 `sel` 调 `Locator.ariaSnapshot()`。 |
| `goldenAria` | `goldenAria(page, name, opts)` | `Promise<object>` | 归一化后的 aria 金标准比对（带行级容差）；`opts.dir` 必填。 |

### `launchBrowser` 选项

| 选项 | 默认 | 含义 |
|---|---|---|
| `headless` | `true` | 只有显式 `false` 才开有头。 |
| `channel` | 无 | `'msedge'`（系统 Edge）或任意 Playwright channel。`'chromium'` / `'bundled'` 视为「不指定 channel」。 |
| `viewport` | `{ width: 1440, height: 900 }` | context 视口。 |

`chromiumSandbox` 恒为 `false`。

### `golden(page, name, opts)`

| 选项 | 默认 | 含义 |
|---|---|---|
| `goldenDir` | — | **必填。** `<name>.png` 所在目录，不存在会自动创建。 |
| `sel` | 整页 | 只截这个元素。 |
| `stabilize` | `true` | 注入 `animation/transition: none` 并等 `document.fonts.ready`。 |
| `pixelThreshold` | `0.1` | `pixelmatch` 的单像素色差阈值。 |
| `maxDiffRatio` | `0.002` | 允许的差异像素**占比**——即 0.2%。 |

首次返回 `{ status: 'created', file }`；在容差内返回 `{ status: 'match', file, diffPixels, diffRatio }`；超出则返回 `{ status: 'diff', file, diffFile?, diffPixels?, diffRatio?, reason? }`——会在金标准旁写一个 `.diff.png`；尺寸不同则直接短路成 `status: 'diff'` 并带 `reason`。容差是**含等号**的：100×100（10000 px）配默认 `0.002` 时，20 个差异像素是 `match`（ratio `0.002`），21 个就是 `diff`（ratio `0.0021`）——两者均已实测。

### `goldenAria(page, name, opts)`

| 选项 | 默认 | 含义 |
|---|---|---|
| `dir` | — | **必填。** `<name>.aria.txt` 所在目录。 |
| `sel` | `'body'` | 取快照的元素。 |
| `maxDiffLines` | `max(3, ceil(较大快照的行数 × 2%))` | 允许的差异行数。 |

快照先归一化（每行 trim、压缩空白、丢空行）。返回 `{ status: 'created' | 'updated' | 'match' | 'diff', file, diffLines? }`；`diff` 时把新快照写到 `<name>.aria.diff.txt`。设 `GOLDEN_UPDATE=1` 重建基线（状态为 `updated`）。

`diffLines` 是**多重集差异**，所以改一行会算成 **2**（基线少一行、新快照多一行）。默认下限是 3，因此这种单行改动仍判 `match`；已与「重写 200 行」一起实测，后者报 `diffLines: 202`、`status: 'diff'`。

### `rects` 返回值

任一选择器没找到时返回 `{ found: false, hasPreview, hasCard }`；否则：

```js
{
  found: true,
  preview: { left, top, bottom, width }, // 四舍五入到 px
  card: { left, top, width },
  leftDiff,       // preview.left - card.left
  widthDiff,      // preview.width - card.width
  gapAboveCard,   // card.top - preview.bottom
}
```

## 注意事项

- **`page` 永远是首参**——`click`、`waitFor`、`smoke` 也不例外。`dsh-plugin-e2e` 的 spec helper 看着不一致，只是因为它们把 `page` 预绑了：那里 `click(sel)` / `waitFor(sel)` / `smoke(attr)` / `dismissOnboarding()` 是已绑 `page` 的包装，而 `enableSetting` / `mockPost` / `typeDraft` / `clickAttr` / `rects` 仍由 spec 自己传 `page`。本包自身从不隐藏 `page`。
- **等待是写死的**：`typeDraft` 600 ms、`clickAttr` 1200 ms、`click` 300 ms（`settleMs`）、`dismissOnboarding` 800 ms。点完别立刻断言 DOM；插件若有防抖，调大 `settleMs`。
- **`goldenDir` / `dir` 实际是必填**：`mkdir(undefined)` 会在任何比对发生之前抛 `TypeError: The "path" argument must be of type string...`，所以拿到的是一个莫名其妙的报错而不是金标准文件。`dsh-plugin-e2e` 总会传这两个值。
- `golden` 比的是像素不是字节——0.2% 容差用来吸收跨机器字体与抗锯齿抖动。`goldenAria` 比的是文本行，所以能容忍布局位移，但容忍不了内容变化。
- 装到的 Playwright 没有 `Locator.ariaSnapshot` 时，`ariaSnapshot` 抛 `ariaSnapshot 不可用（需较新 Playwright）`。
- `enableSetting` 写入的是字符串；要在插件读取该开关的那次 reload / `goto` **之前**调用。
- `dsh-plugin-e2e/browser` 原样转发本包，原有的 `dsh-plugin-e2e/browser` 导入继续可用。

## 许可证

MIT
