# dsh-plugin-testkit

English | [简体中文](./README.zh-CN.md)

Unit-test the **client half** of a DSH plugin without booting DSH: evaluate the plugin's `client.js` in a `node:vm` sandbox with a fake `window.__ModuleLoader__` and a React stub, then assert on the slots it registered.

This is a **pure library** — no `bin`, no CLI. It covers client-side *logic* (does `apply` run, which slots get registered, what does it log). It does **not** replace end-to-end tests.

> Part of [**dsh-plugin-toolchain**](https://github.com/metal-huang/dsh-plugin-toolchain) — the 13-package testing, isolated runtime, benchmarking, and quality-gate toolchain for DeepSeek Harness (DSH) plugin authors.

| Stage | Packages |
|---|---|
| **Scaffold & Unit** | [dsh-plugin-scaffold-kit](https://www.npmjs.com/package/dsh-plugin-scaffold-kit) · **dsh-plugin-testkit** *(this package)* |
| **Isolated E2E & UI** | [dsh-plugin-e2e](https://www.npmjs.com/package/dsh-plugin-e2e) · [dsh-isolated-env](https://www.npmjs.com/package/dsh-isolated-env) · [dsh-llm-mock](https://www.npmjs.com/package/dsh-llm-mock) · [dsh-plugin-ui-actions](https://www.npmjs.com/package/dsh-plugin-ui-actions) · [dsh-session-assert](https://www.npmjs.com/package/dsh-session-assert) |
| **Benchmark & Diagnose** | [dsh-plugin-bench](https://www.npmjs.com/package/dsh-plugin-bench) · [dsh-plugin-compat](https://www.npmjs.com/package/dsh-plugin-compat) · [dsh-plugin-diagnose](https://www.npmjs.com/package/dsh-plugin-diagnose) · [dsh-plugin-repro](https://www.npmjs.com/package/dsh-plugin-repro) |
| **Release & Gate** | [dsh-plugin-publish-check](https://www.npmjs.com/package/dsh-plugin-publish-check) · [dsh-plugin-gate-kit](https://www.npmjs.com/package/dsh-plugin-gate-kit) |

## Install

```bash
npm i -D dsh-plugin-testkit
```

- Node >= 22.15.0.
- No runtime dependencies.

## Quick start

```js
import { loadClientModule, applyAndListSlots, hasSlot } from 'dsh-plugin-testkit'
import { readFileSync } from 'node:fs'

const mod = loadClientModule(readFileSync('client.js', 'utf8'), { id: 'my-plugin' })

const slots = applyAndListSlots(mod)
// [{ name: 'conversation.composer.dock', id: 'my-plugin', order: 5 }]

if (!hasSlot(mod, 'conversation.composer.dock')) throw new Error('dock slot missing')
```

## API

All 3 exports.

| Export | Signature | Returns | Behavior |
|---|---|---|---|
| `loadClientModule` | `loadClientModule(source, { id = 'plugin', extraRequire = {} } = {})` | sandbox handle | Runs `source` in a fresh `node:vm` context and returns the captured module plus helpers. |
| `applyAndListSlots` | `applyAndListSlots(clientModule)` | `Array<{ name, id, order }>` | Runs one idempotent `apply()` and maps the registrations to plain descriptors. |
| `hasSlot` | `hasSlot(clientModule, name, slotId?)` | `boolean` | Whether the **latest** `apply()` registered `name`; when `slotId` is given, its `id` must match too. |

### The handle returned by `loadClientModule`

| Field | Type | Meaning |
|---|---|---|
| `id` | `string` | The `id` you passed in. Used for the object and the vm filename only — it does **not** rewrite any slot or bundle id inside the source. |
| `module` | `object` | What the plugin's factory returned (must be an object with `apply(ctx)`). |
| `registrations` | `Array<{ def, comp }>` | Live list of `slots.register(def, comp)` calls. |
| `ctx` | `object` | The fake plugin context: `{ slots, logger, config: {}, on() {}, emit() {} }`. |
| `logs` | `Array` | Captured console calls as `['log' \| 'info' \| 'warn' \| 'error' \| 'debug', ...args]`. |
| `apply()` | `() => Array<{def, comp}>` | **Idempotent**: clears `registrations` first, then calls `module.apply(ctx)`. Repeated calls never accumulate duplicates. |

### `extraRequire`

`require(name)` resolves in this order: `extraRequire[name]` → the built-in `react` stub → throw.

```js
const mod = loadClientModule(src, {
  id: 'my-plugin',
  extraRequire: { '@dsh/ui': { Button: () => null } },
})
```

An unresolved module throws `dsh-plugin-testkit: 未提供 require("<name>")；用 extraRequire 传入`.

### `loadClientModule` failures

It throws, rather than returning a half-built handle, when the source is not shaped like a DSH client module. All four are verified:

| Condition | Error |
|---|---|
| Never called `window.__ModuleLoader__.load(...)` | `dsh-plugin-testkit: 客户端未调用 window.__ModuleLoader__.load(...)` |
| The factory returned a non-object (e.g. `42`, `null`) | `dsh-plugin-testkit: factory 未返回模块对象` |
| The returned object has no `apply` function | `dsh-plugin-testkit: 模块对象缺少 apply(ctx) 方法` |
| `slots.register` called without a definition object | `dsh-plugin-testkit: slots.register 需要定义对象，收到 undefined` |

The object check is `typeof captured === 'object'`, so an array passes it and then fails on the missing `apply`.

## Notes

- **Not a security boundary.** `node:vm` is a logic sandbox that can be escaped — run only **trusted test sources** in it, never third-party or user-supplied plugin code.
- **`window === globalThis`** (matching browser semantics), so code that writes `window.foo` or bare `foo` hits the same object.
- **`console` and timers are isolated stubs.** Logs land in `mod.logs` instead of the terminal; `setTimeout` / `setInterval` return `0` and never fire, so nothing can keep the host process alive.
- **`register` and `inject` both return disposers**, matching the real DSH contract. `register`'s disposer removes the record from `registrations`; `inject`'s invokes the disposer returned by `fn()` when it returns one (otherwise a no-op).
- **React hooks are simplified stubs.** `useState` / `useReducer` accept functional updates but never trigger a re-render; `useEffect` and `useLayoutEffect` are no-ops; `useMemo` runs the factory on every call; `useCallback` returns the function as-is; `memo` is identity. Components are never rendered — `createElement` just builds `{ type, props, children }`.
- **This tests the client half only.** Anything that depends on real rendering, effects, layout or DSH host wiring still needs an end-to-end test (`dsh-plugin-e2e`).
- The `document` stub is minimal (`createElement`, `addEventListener`, `querySelector` returning `null`); DOM-heavy code will need real browser coverage.

## License

MIT
