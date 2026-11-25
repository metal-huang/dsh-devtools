import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkNative } from '../src/preflight.mjs'

test('空目录（无 node_modules）无问题', () => {
  const d = mkdtempSync(join(tmpdir(), 'gk-'))
  assert.deepEqual(checkNative(d), [])
})

test('检出"非当前平台"的原生包', () => {
  const d = mkdtempSync(join(tmpdir(), 'gk-'))
  mkdirSync(join(d, 'node_modules', 'jscpd'), { recursive: true })
  mkdirSync(join(d, 'node_modules', 'jscpd-windows-x64-gnu'), { recursive: true })
  mkdirSync(join(d, 'node_modules', 'jscpd-linux-x64-gnu'), { recursive: true })
  const problems = checkNative(d)
  assert.ok(problems.some((p) => p.type === 'wrong-os'))
})
