import test from 'node:test'
import assert from 'node:assert/strict'
import { runBench } from '../src/index.mjs'

test('runBench: 需要 config', () => {
  assert.throws(() => runBench({}), /需要 config/)
})

test('runBench: runs 必须正整数', () => {
  assert.throws(() => runBench({ config: 'x', runs: 0 }), /正整数/)
  assert.throws(() => runBench({ config: 'x', runs: 1.5 }), /正整数/)
})

test('runBench: config 不存在报错', () => {
  assert.throws(() => runBench({ config: './definitely-not-here.config.mjs' }), /config 不存在/)
})
