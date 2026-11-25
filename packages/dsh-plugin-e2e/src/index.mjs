// 公共入口：spec 定义 + 断言 + 复用 instance/browser 助手。
export {
  startInstance,
  freePort,
  seedWorkspace,
  mockPatch,
  DEFAULT_DSH_CLI,
} from 'dsh-isolated-env'
export * from './browser.mjs'

/** spec 只是原样返回函数（保留未来加 schema/元数据的位置）。 */
export function defineSpec(fn) {
  return fn
}

/** 真值断言：失败即抛，CLI 会记为 fail 并退出非 0。 */
export function expect(cond, msg) {
  if (!cond) throw new Error('断言失败: ' + msg)
}

/** 数值近似断言（容差像素）。 */
export function expectClose(actual, expected, tol, msg) {
  expect(
    typeof actual === 'number' && Math.abs(actual - expected) <= tol,
    `${msg}（实际 ${actual}，期望 ${expected} ±${tol}）`,
  )
}
