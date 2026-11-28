import test from 'node:test'
import assert from 'node:assert/strict'
import { loadClientModule } from '../src/index.mjs'

const SOURCE = `window.__ModuleLoader__.load({ id: 'x', factory(require) { return { apply(ctx) {} } } })`

test('register 返回的 disposer 会从 registrations 移除', () => {
  let dispose
  const m = loadClientModule(
    `window.__ModuleLoader__.load({ id: 'x', factory() { return { apply(ctx) { globalThis.__d = ctx.slots.register({ name: 'a', id: 'i' }, () => {}) } } } })`,
  )
  m.apply()
  assert.equal(m.registrations.length, 1)
  // 通过 ctx 再注册一次拿 disposer 直接验证
  dispose = m.ctx.slots.register({ name: 'b', id: 'j' }, () => {})
  assert.equal(m.registrations.length, 2)
  dispose()
  assert.equal(m.registrations.length, 1)
})

test('inject 返回 fn() 的 disposer 并被调用', () => {
  const m = loadClientModule(SOURCE)
  let called = 0
  let disposed = 0
  const d = m.ctx.slots.inject('x', () => {
    called++
    return () => {
      disposed++
    }
  })
  assert.equal(called, 1)
  d()
  assert.equal(disposed, 1)
})

test('inject 的 fn 不返回函数时 disposer 为 no-op', () => {
  const m = loadClientModule(SOURCE)
  const d = m.ctx.slots.inject('x', () => {})
  assert.equal(typeof d, 'function')
  d()
})
