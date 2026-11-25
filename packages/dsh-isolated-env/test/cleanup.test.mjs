import test from 'node:test'
import assert from 'node:assert/strict'
import { shouldRemoveHome } from '../src/index.mjs'

test('自建 home 且未 keepHome -> 清理', () => {
  assert.equal(shouldRemoveHome({ ownHome: true, keepHome: false }), true)
})
test('调用方传入的 home 永不清理（数据保护 P0）', () => {
  assert.equal(shouldRemoveHome({ ownHome: false, keepHome: false }), false)
})
test('keepHome 时不清理', () => {
  assert.equal(shouldRemoveHome({ ownHome: true, keepHome: true }), false)
})
