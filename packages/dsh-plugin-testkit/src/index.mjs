// dsh-plugin-testkit：轻量沙箱跑「插件客户端半侧」，抓 slot 注册并断言——不需要起完整 DSH。
// 仅用于**可信测试源码**：node:vm 不是安全隔离，不要用它执行不可信代码。
import vm from 'node:vm'

function makeReactStub() {
  const createElement = (type, props, ...children) => ({ type, props: props || {}, children })
  return {
    createElement,
    Fragment: 'Fragment',
    useState(initial) {
      let v = typeof initial === 'function' ? initial() : initial
      const set = (next) => {
        v = typeof next === 'function' ? next(v) : next
      }
      return [v, set]
    },
    useReducer(reducer, init) {
      let s = init
      const dispatch = (action) => {
        s = reducer(s, action)
      }
      return [s, dispatch]
    },
    useEffect() {},
    useLayoutEffect() {},
    useMemo(fn) {
      return fn()
    },
    useCallback(fn) {
      return fn
    },
    useRef(v) {
      return { current: v }
    },
    memo(c) {
      return c
    },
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
      if (typeof fn !== 'function') return () => {}
      const d = fn()
      return typeof d === 'function' ? d : () => {}
    },
    register(def, comp) {
      if (!def || typeof def !== 'object') {
        throw new Error('dsh-plugin-testkit: slots.register 需要定义对象，收到 ' + String(def))
      }
      const rec = { def, comp }
      registrations.push(rec)
      // 与真实 API 一致：返回 disposer 函数
      return () => {
        const i = registrations.indexOf(rec)
        if (i >= 0) registrations.splice(i, 1)
      }
    },
  }
  const logs = []
  const fakeConsole = {
    log: (...a) => logs.push(['log', ...a]),
    info: (...a) => logs.push(['info', ...a]),
    warn: (...a) => logs.push(['warn', ...a]),
    error: (...a) => logs.push(['error', ...a]),
    debug: (...a) => logs.push(['debug', ...a]),
  }
  const noopTimer = () => 0
  const ctx = { slots, logger: fakeConsole, config: {}, on() {}, emit() {} }
  const react = makeReactStub()
  const fakeRequire = (n) => {
    if (Object.prototype.hasOwnProperty.call(extraRequire, n)) return extraRequire[n]
    if (n === 'react') return react
    throw new Error('dsh-plugin-testkit: 未提供 require("' + n + '")；用 extraRequire 传入')
  }
  let loaded = false
  let captured = null
  const docStub = {
    createElement: () => ({
      style: {},
      appendChild() {},
      setAttribute() {},
      addEventListener() {},
    }),
    addEventListener() {},
    querySelector: () => null,
  }
  // window === globalThis（同浏览器语义）；console/定时器用隔离桩，避免污染或挂住宿主进程。
  const sandbox = {
    console: fakeConsole,
    document: docStub,
    setTimeout: noopTimer,
    clearTimeout() {},
    setInterval: noopTimer,
    clearInterval() {},
    React: react,
  }
  sandbox.window = sandbox
  sandbox.globalThis = sandbox
  sandbox.__ModuleLoader__ = {
    load({ id: lid, factory }) {
      loaded = true
      captured = factory(fakeRequire)
    },
  }
  const context = vm.createContext(sandbox)
  vm.runInContext(source, context, { filename: id + '.client.js' })
  if (!loaded) throw new Error('dsh-plugin-testkit: 客户端未调用 window.__ModuleLoader__.load(...)')
  if (!captured || typeof captured !== 'object')
    throw new Error('dsh-plugin-testkit: factory 未返回模块对象')
  if (typeof captured.apply !== 'function')
    throw new Error('dsh-plugin-testkit: 模块对象缺少 apply(ctx) 方法')
  return {
    id,
    module: captured,
    registrations,
    ctx,
    logs,
    // 幂等：每次 apply 先清空再执行，避免重复调用累加出重复注册
    apply() {
      registrations.length = 0
      captured.apply(ctx)
      return registrations
    },
  }
}

/** 跑一次 apply（幂等），返回 [{name,id,order}]。 */
export function applyAndListSlots(clientModule) {
  clientModule.apply()
  return clientModule.registrations.map((r) => ({
    name: r.def && r.def.name,
    id: r.def && r.def.id,
    order: r.def && r.def.order,
  }))
}

/** 是否注册了指定 slot（可选校验 id）。读取最近一次 apply 的结果。 */
export function hasSlot(clientModule, name, slotId) {
  return clientModule.registrations.some(
    (r) => r.def && r.def.name === name && (!slotId || r.def.id === slotId),
  )
}
