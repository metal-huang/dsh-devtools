# dsh-plugin-testkit

轻量单测工具：在沙箱里跑 **DSH 插件客户端半侧**（`client.js`），抓 `slots.register` 并断言——不用起完整 DSH。

```js
import { loadClientModule, applyAndListSlots, hasSlot } from 'dsh-plugin-testkit'
import { readFileSync } from 'node:fs'

const src = readFileSync('client.js', 'utf8')
const mod = loadClientModule(src, { id: 'my-plugin' })
const slots = applyAndListSlots(mod)
// slots => [{ name: 'conversation.composer.dock', id: 'my-plugin', order: 5 }]
```

- 提供假 `window.__ModuleLoader__.load` 与 `require('react')` 桩（内置 `createElement`/常见 hook 桩），在 `node:vm` 沙箱执行；插件调 `ctx.slots.register(def, comp)` 会被记录。
- `hasSlot(mod, name, id?)`：断言是否注册了某 slot。
- 需要插件用到别的模块时用 `extraRequire: { 'x': stub }` 注入。
- 边界：这是**逻辑级**沙箱（不渲染 React、不跑真实 DOM）。若插件在 load 时强依赖 `document`，可后续接 jsdom（本版本只提供最小 DOM 桩）。
