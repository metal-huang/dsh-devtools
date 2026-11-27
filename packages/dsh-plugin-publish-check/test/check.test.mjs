import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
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

function makeBinPackage(binPath, firstLine = '#!/usr/bin/env node', stringForm = false) {
  const d = mkdtempSync(join(tmpdir(), 'pc-bin-'))
  mkdirSync(join(d, 'src'))
  writeFileSync(
    join(d, 'package.json'),
    JSON.stringify({
      name: 'x-cli',
      version: '0.1.0',
      license: 'MIT',
      description: 'x',
      repository: { type: 'git', url: 'https://github.com/a/b' },
      type: 'module',
      exports: { '.': './src/index.mjs' },
      bin: stringForm ? binPath : { 'x-cli': binPath },
      files: ['src/'],
    }),
  )
  writeFileSync(join(d, 'src/index.mjs'), 'export const x = 1\n')
  writeFileSync(join(d, 'src/cli.mjs'), firstLine + '\nconsole.log("ok")\n')
  return d
}

test('bin 缺 node shebang 会直接报错（POSIX .bin 会被当 shell 执行）', () => {
  const r = checkPublish(makeBinPackage('src/cli.mjs', '// no shebang'))
  assert.ok(r.errors.some((x) => x.includes('缺少 node shebang')))
})

test('bin 带正确 shebang 时通过跨平台可执行性检查', () => {
  assert.deepEqual(checkPublish(makeBinPackage('src/cli.mjs')).errors, [])
})

test('bin 路径带 ./ 前缀会报错（npm 发布时会移除该命令）', () => {
  const r = checkPublish(makeBinPackage('./src/cli.mjs'))
  assert.ok(r.errors.some((x) => x.includes('不应以 ./ 开头')))
})

test('字符串形式的 bin 也执行同样的 shebang 检查', () => {
  const r = checkPublish(makeBinPackage('src/cli.mjs', '// no shebang', true))
  assert.ok(r.errors.some((x) => x.includes('缺少 node shebang')))
})
