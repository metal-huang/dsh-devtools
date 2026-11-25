# dsh-plugin-testkit

轻量单测工具：在沙箱里跑 **DSH 插件客户端半侧**（`client.js`），抓 `slots.register` 并断言——不用起完整 DSH。

```js
import { loadClientModule, applyAndListSlots, hasSlot } from 'dsh-plugin-testkit'
import { readFileSync } from 'node:fs'

const mod = loadClientModule(readFileSync('client.js', 'utf8'), { id: 'my-plugin' })
const slots = applyAndListSlots(mod) // [{ name: 'conversation.composer.dock', id: 'my-plugin', order: 5 }]
```

- 假 `window.__ModuleLoader__.load` + `require('react')` 桩（内置 `createElement` 与常见 hook 桩；hook 是**简化实现**，不驱动真实渲染/副作用），在 `node:vm` 沙箱执行；插件调 `ctx.slots.register(def, comp)` 会被记录。
- `slots.register` / `slots.inject` **返回 disposer 函数**（与真实 DSH 契约一致）。
- `applyAndListSlots(mod)` **幂等**：每次 apply 先清空再执行，重复调用不会累加重复注册。
- `hasSlot(mod, name, id?)`：断言最近一次 apply 是否注册了某 slot。
- 需要插件用到别的模块时用 `extraRequire: { 'x': stub }` 注入；未提供的模块会明确报错。

## 边界（重要）
- 这是**逻辑级沙箱**，**不是安全隔离**：只用于**可信测试源码**，不要用它执行不可信插件代码（`node:vm` 可被逃逸）。
- `window === globalThis`（同浏览器语义）；`console` 与定时器是**隔离桩**（日志进 `mod.logs`，定时器不真正计时），避免污染或挂住宿主进程。
- React hook 为简化桩：`useState/useReducer` 支持函数式更新但不触发重渲染，`useEffect` 为空操作；依赖真实副作用渲染的断言请用 E2E。
- `opts.id` 只用于对象 id 与 vm 文件名，不会改写源码里的 slot/bundle id（以源码为准）。
