# dsh-plugin-ui-actions

DSH UI 自动化动作库（Playwright）：插件无关的通用动作，供 DSH 插件 E2E/spec 复用。

```js
import { launchBrowser, dismissOnboarding, enableSetting, mockPost, typeDraft, click, waitFor, rects, golden, ariaSnapshot, smoke } from 'dsh-plugin-ui-actions'
const { browser, context, page } = await launchBrowser({ channel: 'msedge' })
```

导出：`launchBrowser` / `dismissOnboarding` / `enableSetting` / `mockPost` / `typeDraft` / `clickAttr` / `click` / `waitFor` / `smoke` / `rects` / `shot` / `golden`（像素容差金标准）/ `ariaSnapshot` / `goldenAria`（aria 容差金标准）。

- 依赖 `playwright-core`（浏览器通道由调用方给：`msedge` 系统 Edge 或 `chromium` 自带）。
- 原 `dsh-plugin-e2e/browser` 现转发到本包，向后兼容。
