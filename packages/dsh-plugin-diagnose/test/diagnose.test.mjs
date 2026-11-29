import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'

const bin = fileURLToPath(new URL('../bin/dsh-plugin-diagnose.mjs', import.meta.url))
const run = (args) => spawnSync(process.execPath, [bin, ...args], { encoding: 'utf8' })

test('未知参数退出 2', () => {
  assert.equal(run(['--bogus']).status, 2)
})

test('--profile-dir 缺值退出 2', () => {
  assert.equal(run(['--profile-dir']).status, 2)
})

test('非 profile 目录退出 1 且提示', () => {
  const r = run(['--profile-dir', tmpdir()])
  assert.equal(r.status, 1)
  assert.match(r.stdout + r.stderr, /不是 profile 目录|profile/)
})
