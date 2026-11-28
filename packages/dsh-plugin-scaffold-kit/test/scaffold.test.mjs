import test from 'node:test'
import assert from 'node:assert/strict'
import { scaffoldFiles } from '../src/index.mjs'

const files = scaffoldFiles({ name: '@local/demo', id: 'demo', slot: 'conversation.composer.dock' })

test('生成文件齐全（含 gate/preflight.mjs）', () => {
  for (const f of [
    'package.json',
    'index.js',
    'src/client.js',
    'build.mjs',
    'cordis.patch.yml',
    'gate/preflight.mjs',
  ]) {
    assert.ok(files[f], '缺少 ' + f)
  }
})

test('生成的 preflight 来自 gate-kit 真源：含 wrong-os 与 missing-current', () => {
  const s = files['gate/preflight.mjs']
  assert.match(s, /wrong-os/)
  assert.match(s, /missing-current/)
  assert.match(s, /NATIVE_RE/)
})

test('默认 private:true（安全默认）', () => {
  assert.match(files['package.json'], /"private": true/)
})
