# dsh-plugin-testkit

[English](./README.md) | 简体中文

不开 DSH 也能单测插件的**客户端半侧**：把插件的 `client.js` 放进 `node:vm` 沙箱，配一个假的 `window.__ModuleLoader__` 和 React 桩执行，然后对它注册的 slot 做断言。

这是**纯库**——没有 `bin`，没有 CLI。它覆盖的是客户端**逻辑**（`apply` 跑没跑、注册了哪些 slot、打了什么日志），**不替代**端到端测试。

> 属于 [**dsh-plugin-toolchain**](https://github.com/metal-huang/dsh-plugin-toolchain) —— 面向 DeepSeek Harness（DSH）插件作者的 13 包测试、隔离运行环境、性能基准与质量门禁工具链。

| 阶段 | 工具包 |
|---|---|
| **脚手架与单测** | [dsh-plugin-scaffold-kit](https://www.npmjs.com/package/dsh-plugin-scaffold-kit) · **dsh-plugin-testkit**（当前包） |
| **隔离环境与 E2E** | [dsh-plugin-e2e](https://www.npmjs.com/package/dsh-plugin-e2e) · [dsh-isolated-env](https://www.npmjs.com/package/dsh-isolated-env) · [dsh-llm-mock](https://www.npmjs.com/package/dsh-llm-mock) · [dsh-plugin-ui-actions](https://www.npmjs.com/package/dsh-plugin-ui-actions) · [dsh-session-assert](https://www.npmjs.com/package/dsh-session-assert) |
| **基准与诊断** | [dsh-plugin-bench](https://www.npmjs.com/package/dsh-plugin-bench) · [dsh-plugin-compat](https://www.npmjs.com/package/dsh-plugin-compat) · [dsh-plugin-diagnose](https://www.npmjs.com/package/dsh-plugin-diagnose) · [dsh-plugin-repro](https://www.npmjs.com/package/dsh-plugin-repro) |
| **发布与门禁** | [dsh-plugin-publish-check](https://www.npmjs.com/package/dsh-plugin-publish-check) · [dsh-plugin-gate-kit](https://www.npmjs.com/package/dsh-plugin-gate-kit) |

## 安装

```bash
npm i -D dsh-plugin-testkit
```

- Node >= 22.15.0。
- 无运行时依赖。

## 快速开始

```js
import { loadClientModule, applyAndListSlots, hasSlot } from 'dsh-plugin-testkit'
import { readFileSync } from 'node:fs'

const mod = loadClientModule(readFileSync('client.js', 'utf8'), { id: 'my-plugin' })

const slots = applyAndListSlots(mod)
// [{ name: 'conversation.composer.dock', id: 'my-plugin', order: 5 }]

if (!hasSlot(mod, 'conversation.composer.dock')) throw new Error('dock slot 没注册')
```

## API

共 3 个导出。

| 导出 | 签名 | 返回 | 行为 |
|---|---|---|---|
| `loadClientModule` | `loadClientModule(source, { id = 'plugin', extraRequire = {} } = {})` | 沙箱句柄 | 在全新的 `node:vm` 上下文里执行 `source`，返回抓到的模块与辅助方法。 |
| `applyAndListSlots` | `applyAndListSlots(clientModule)` | `Array<{ name, id, order }>` | 跑一次幂等的 `apply()`，把注册记录映射成纯描述对象。 |
| `hasSlot` | `hasSlot(clientModule, name, slotId?)` | `boolean` | **最近一次** `apply()` 是否注册了 `name`；给了 `slotId` 还要求 `id` 也匹配。 |

### `loadClientModule` 返回的句柄

| 字段 | 类型 | 含义 |
|---|---|---|
| `id` | `string` | 你传进来的 `id`。只用于对象标识与 vm 文件名——**不会**改写源码里的任何 slot / bundle id。 |
| `module` | `object` | 插件 factory 返回的模块对象（必须是带 `apply(ctx)` 的对象）。 |
| `registrations` | `Array<{ def, comp }>` | `slots.register(def, comp)` 调用的实时列表。 |
| `ctx` | `object` | 假的插件上下文：`{ slots, logger, config: {}, on() {}, emit() {} }`。 |
| `logs` | `Array` | 捕获的 console 调用，形如 `['log' \| 'info' \| 'warn' \| 'error' \| 'debug', ...args]`。 |
| `apply()` | `() => Array<{def, comp}>` | **幂等**：先清空 `registrations`，再调 `module.apply(ctx)`。重复调用不会累加出重复注册。 |

### `extraRequire`

`require(name)` 的解析顺序：`extraRequire[name]` → 内置 `react` 桩 → 抛错。

```js
const mod = loadClientModule(src, {
  id: 'my-plugin',
  extraRequire: { '@dsh/ui': { Button: () => null } },
})
```

模块没提供会抛 `dsh-plugin-testkit: 未提供 require("<name>")；用 extraRequire 传入`。

### `loadClientModule` 的失败情形

源码不像 DSH 客户端模块时它**直接抛错**，不会返回半成品句柄。四种情形均已实测：

| 情形 | 报错 |
|---|---|
| 始终没调 `window.__ModuleLoader__.load(...)` | `dsh-plugin-testkit: 客户端未调用 window.__ModuleLoader__.load(...)` |
| factory 返回的不是对象（如 `42`、`null`） | `dsh-plugin-testkit: factory 未返回模块对象` |
| 返回的对象没有 `apply` 函数 | `dsh-plugin-testkit: 模块对象缺少 apply(ctx) 方法` |
| `slots.register` 调用时没传定义对象 | `dsh-plugin-testkit: slots.register 需要定义对象，收到 undefined` |

对象判断用的是 `typeof captured === 'object'`，所以数组能过这一关，随后卡在缺少 `apply` 上。

## 注意事项

- **不是安全边界。** `node:vm` 只是逻辑沙箱，可以被逃逸——只能拿它跑**可信的测试源码**，绝不要用它执行第三方或用户提供的插件代码。
- **`window === globalThis`**（同浏览器语义），所以写 `window.foo` 和写裸 `foo` 落到同一个对象。
- **`console` 与定时器是隔离桩。** 日志进 `mod.logs` 而不打到终端；`setTimeout` / `setInterval` 返回 `0` 且永不触发，不会挂住宿主进程。
- **`register` 与 `inject` 都返回 disposer**，与真实 DSH 契约一致。`register` 的 disposer 把记录从 `registrations` 里摘掉；`inject` 的是个空操作 `() => {}`，因为 `inject(name, fn)` 只是在 `fn` 是函数时直接调 `fn()`。
- **React hook 是简化桩。** `useState` / `useReducer` 支持函数式更新但不触发重渲染；`useEffect` 与 `useLayoutEffect` 是空操作；`useMemo` 每次调用都跑工厂；`useCallback` 原样返回函数；`memo` 是恒等。组件从不真正渲染——`createElement` 只拼出 `{ type, props, children }`。
- **它只测客户端半侧。** 依赖真实渲染、副作用、布局或 DSH 宿主接线的部分，仍需端到端测试（`dsh-plugin-e2e`）。
- `document` 桩极其精简（`createElement`、`addEventListener`、`querySelector` 返回 `null`）；重度操作 DOM 的代码需要真实浏览器覆盖。

## 许可证

MIT
