// dsh-plugin-testkit：轻量沙箱跑「插件客户端半侧」，抓取 slot 注册并断言——不需要起完整 DSH。
// 原理：在 node:vm 沙箱里提供 window.__ModuleLoader__.load + 一个 require('react') 桩，
// 执行插件 client.js 抓 factory 的返回值，再用假 ctx.slots 跑 apply() 记录注册。
import vm from 'node:vm'

function makeReactStub() {
  const createElement = (type, props, ...children) => ({ type, props: props || {}, children })
  const hook = (v) => [v, () => {}]
  return {
    createElement,
    Fragment: 'Fragment',
    useState: hook,
    useReducer: (r, i) => [i, () => {}],
    useEffect: () => {},
    useLayoutEffect: () => {},
    useMemo: (fn) => fn(),
    useCallback: (fn) => fn,
    useRef: (v) => ({ current: v }),
    memo: (c) => c,
  }
}

/**
 * @param {string} source 插件 client.js 源码
 * @param {{id?:string, extraRequire?:Record<string,any>}} opts
 */
export function loadClientModule(source, { id = 'plugin', extraRequire = {} } = {}) {
  const registrations = []
  const slots = {
    inject(name, fn) {
      if (typeof fn === 'function') fn()
      return slots
    },
    register(def, comp) {
      registrations.push({ def, comp })
      return comp
    },
  }
  const ctx = { slots, logger: console, config: {}, on() {}, emit() {} }
  const react = makeReactStub()
  const fakeRequire = (n) => {
    if (Object.prototype.hasOwnProperty.call(extraRequire, n)) return extraRequire[n]
    if (n === 'react') return react
    throw new Error('dsh-plugin-testkit: 未提供 require("' + n + '")；用 extraRequire 传入')
  }
  let captured = null
  const docStub = { createElement: () => ({ style: {}, appendChild() {}, setAttribute() {} }), addEventListener() {}, querySelector: () => null }
  const windowObj = {
    __ModuleLoader__: {
      load({ id: lid, factory }) {
        captured = factory(fakeRequire)
      },
    },
    document: docStub,
  }
  const sandbox = { window: windowObj, document: docStub, console, setTimeout, clearTimeout, React: react }
  sandbox.globalThis = sandbox
  const context = vm.createContext(sandbox)
  vm.runInContext(source, context, { filename: id + '.client.js' })
  if (!captured) throw new Error('dsh-plugin-testkit: 客户端未调用 window.__ModuleLoader__.load(...)')
  return {
    id,
    module: captured,
    registrations,
    ctx,
    apply() {
      captured.apply(ctx)
      return registrations
    },
  }
}

/** 跑 apply()，返回 [{name,id,order}]。 */
export function applyAndListSlots(clientModule) {
  clientModule.apply()
  return clientModule.registrations.map((r) => ({
    name: r.def && r.def.name,
    id: r.def && r.def.id,
    order: r.def && r.def.order,
  }))
}

/** 是否注册了指定 slot（可选校验 id）。 */
export function hasSlot(clientModule, name, slotId) {
  return clientModule.registrations.some((r) => r.def && r.def.name === name && (!slotId || r.def.id === slotId))
}
