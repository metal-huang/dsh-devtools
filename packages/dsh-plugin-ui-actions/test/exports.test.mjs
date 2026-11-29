import test from 'node:test'
import assert from 'node:assert/strict'
import * as ui from '../src/index.mjs'

const NAMES = [
  'launchBrowser',
  'dismissOnboarding',
  'enableSetting',
  'mockPost',
  'typeDraft',
  'clickAttr',
  'click',
  'waitFor',
  'smoke',
  'rects',
  'shot',
  'golden',
  'ariaSnapshot',
  'goldenAria',
]

test('ui-actions 导出 14 个动作且均为函数', () => {
  assert.equal(Object.keys(ui).length, NAMES.length)
  for (const n of NAMES) assert.equal(typeof ui[n], 'function', n + ' 不是函数')
})
