import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkPublish, entriesMissingFromTarball } from '../src/index.mjs'

test('健康的插件包：无错误', () => {
  const d = mkdtempSync(join(tmpdir(), 'pc-'))
  const pj = {
    name: 'x-plugin',
    version: '0.1.0',
    private: false,
    license: 'MIT',
    description: 'x',
    repository: { type: 'git', url: 'https://github.com/a/b' },
    exports: { '.': './index.js', './client': './client.js' },
    files: ['index.js', 'client.js', 'cordis.patch.yml'],
    dsh: { bundle: { patch: './cordis.patch.yml' }, client: { platform: 'web' } },
  }
  writeFileSync(join(d, 'package.json'), JSON.stringify(pj))
  writeFileSync(join(d, 'index.js'), 'export function apply() {}\n')
  writeFileSync(join(d, 'client.js'), '// client\n')
  writeFileSync(join(d, 'cordis.patch.yml'), '- insert: []\n')
  const r = checkPublish(d)
  assert.deepEqual(r.errors, [])
})

test('tarball 缺入口文件会被检出（P0 发布盲区）', () => {
  const targets = [
    ['main', 'src/index.mjs'],
    ['bin:x', './bin/x.mjs'],
  ]
  assert.deepEqual(entriesMissingFromTarball(targets, ['README.md']), [
    ['main', 'src/index.mjs'],
    ['bin:x', 'bin/x.mjs'],
  ])
  assert.deepEqual(entriesMissingFromTarball(targets, ['src/index.mjs', 'bin/x.mjs']), [])
})

test('通配 exports 无匹配文件也会被检出（P0 盲区）', () => {
  const d = mkdtempSync(join(tmpdir(), 'pc-glob-'))
  const missing = entriesMissingFromTarball([['exports/./x', './dist/*.js']], [], d)
  assert.equal(missing.length, 1)
  assert.match(String(missing[0][1]), /无匹配文件/)
})
