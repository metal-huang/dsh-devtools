import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runFileChecks } from '../src/checks.mjs'

test('profile 里的库/工具包（无 dsh.bundle、exports 指 .）不应误报 client.js', () => {
  const prof = mkdtempSync(join(tmpdir(), 'compat-prof-'))
  writeFileSync(
    join(prof, 'package.json'),
    JSON.stringify({ name: 'p', dependencies: { 'lib-x': '^1.0.0' } }),
  )
  const lib = join(prof, 'node_modules', 'lib-x')
  mkdirSync(lib, { recursive: true })
  writeFileSync(
    join(lib, 'package.json'),
    JSON.stringify({ name: 'lib-x', version: '1.0.0', exports: { '.': './index.js' } }),
  )
  writeFileSync(join(lib, 'index.js'), 'export const x = 1\n')
  const r = runFileChecks(prof)
  assert.deepEqual(r.issues, [])
})

test('bundle 插件仅用 exports["."] 声明 client 且缺 client.js -> 仍应报缺失', () => {
  const prof = mkdtempSync(join(tmpdir(), 'compat-prof-'))
  writeFileSync(
    join(prof, 'package.json'),
    JSON.stringify({ name: 'p', dependencies: { bp: '^1.0.0' } }),
  )
  const bp = join(prof, 'node_modules', 'bp')
  mkdirSync(bp, { recursive: true })
  writeFileSync(
    join(bp, 'package.json'),
    JSON.stringify({
      name: 'bp',
      version: '1.0.0',
      exports: { '.': './client.js' },
      dsh: { bundle: { patch: './cordis.patch.yml' } },
    }),
  )
  writeFileSync(join(bp, 'cordis.patch.yml'), '- insert: []\n')
  const r = runFileChecks(prof)
  assert.ok(r.issues.some((x) => x.includes('client.js 缺失')))
})
