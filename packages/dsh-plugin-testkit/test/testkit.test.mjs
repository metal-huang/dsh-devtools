import test from 'node:test'
import assert from 'node:assert/strict'
import { loadClientModule, applyAndListSlots, hasSlot } from '../src/index.mjs'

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

const TWO_SLOTS = `window.__ModuleLoader__.load({ id: 'x', factory() { return { apply(ctx) {
  ctx.slots.register({ name: 'slot.a', id: 'a', order: 1 }, () => {})
  ctx.slots.register({ name: 'slot.b', id: 'b', order: 2 }, () => {})
} } } })`

test('applyAndListSlots 返回按注册顺序的 {name,id,order}', () => {
  const m = loadClientModule(TWO_SLOTS)
  assert.deepEqual(applyAndListSlots(m), [
    { name: 'slot.a', id: 'a', order: 1 },
    { name: 'slot.b', id: 'b', order: 2 },
  ])
})

test('hasSlot 按 name 判定，可选用 id 收窄', () => {
  const m = loadClientModule(TWO_SLOTS)
  m.apply()
  assert.equal(hasSlot(m, 'slot.a'), true)
  assert.equal(hasSlot(m, 'slot.a', 'a'), true)
  assert.equal(hasSlot(m, 'slot.a', 'b'), false)
  assert.equal(hasSlot(m, 'slot.missing'), false)
})

test('apply 重入不累积：重复 apply 后注册数不变', () => {
  const m = loadClientModule(TWO_SLOTS)
  m.apply()
  assert.equal(m.registrations.length, 2)
  m.apply()
  assert.equal(m.registrations.length, 2, '第二次 apply 前应清空，不应累加')
})

test('未知 require 时抛出且提示用 extraRequire 传入', () => {
  assert.throws(
    () =>
      loadClientModule(
        `window.__ModuleLoader__.load({ id: 'x', factory(require) { require('missing-dep'); return { apply() {} } } })`,
      ),
    /未提供 require|missing-dep/,
  )
})

test('模块对象缺少 apply 时抛出', () => {
  assert.throws(
    () => loadClientModule(`window.__ModuleLoader__.load({ id: 'x', factory() { return {} } })`),
    /缺少 apply/,
  )
})

test('未调用 __ModuleLoader__.load 时抛出', () => {
  assert.throws(() => loadClientModule(`const x = 1`), /未调用 window\.__ModuleLoader__/)
})

test('extraRequire 覆盖内置 require（含 react）', () => {
  const m = loadClientModule(
    `window.__ModuleLoader__.load({ id: 'x', factory(require) { const React = require('react'); return { apply(ctx) { ctx.slots.register({ name: React.tag }, () => {}) } } } })`,
    { extraRequire: { react: { tag: 'custom.react' } } },
  )
  m.apply()
  assert.equal(hasSlot(m, 'custom.react'), true, 'extraRequire 应优先于内置 react 桩')
})
