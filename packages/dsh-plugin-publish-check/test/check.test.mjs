import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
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

test('bin 路径带 ./ 前缀降级为 warn（现代 npm 会自动规范化，但仍建议去掉 ./）', () => {
  const r = checkPublish(makeBinPackage('./src/cli.mjs'))
  assert.equal(
    r.errors.some((x) => x.includes('不应以 ./ 开头')),
    false,
    '不应再把 bin ./ 前缀当 error',
  )
  assert.ok(r.warnings.some((x) => x.includes('不应以 ./ 开头')))
  const c = r.checks.find((x) => x.status === 'warn' && x.name.includes('不应以 ./ 开头'))
  assert.match(c.fix, /现代 npm 会自动规范化/)
})

test('files 中以 ! 开头的排除模式不误报文件不存在', () => {
  const d = mkdtempSync(join(tmpdir(), 'pc-neg-files-'))
  mkdirSync(join(d, 'dist'))
  writeFileSync(join(d, 'dist', 'index.js'), 'export const ok = 1\n')
  writeFileSync(
    join(d, 'package.json'),
    JSON.stringify({
      name: 'x-neg-files',
      version: '0.1.0',
      license: 'MIT',
      description: 'test',
      repository: { type: 'git', url: 'https://github.com/a/b' },
      exports: { '.': './dist/index.js' },
      files: ['dist/', '!**/*.map', '!docs/demo.md', '!examples/demo/node_modules'],
    }),
  )
  const r = checkPublish(d)
  assert.deepEqual(r.errors, [])
  assert.deepEqual(r.warnings, [])
})

test('--pack 使用 --ignore-scripts，审计第三方目录不触发 prepack/prepare', () => {
  const d = mkdtempSync(join(tmpdir(), 'pc-pack-safe-'))
  const marker = join(d, 'should-not-exist.txt')
  // 使用无嵌套双引号的跨平台命令：若任一生命周期脚本真的被执行，POSIX/Windows 均会真实落盘 marker。
  const trigger = `node -e "require('node:fs').writeFileSync('should-not-exist.txt','pwned')"`
  writeFileSync(join(d, 'index.js'), 'export const x = 1\n')
  writeFileSync(
    join(d, 'package.json'),
    JSON.stringify({
      name: 'x-pack-safe',
      version: '0.1.0',
      license: 'MIT',
      description: 'test',
      repository: { type: 'git', url: 'https://github.com/a/b' },
      exports: { '.': './index.js' },
      files: ['index.js'],
      scripts: {
        prepack: trigger,
        prepare: trigger,
      },
    }),
  )
  const r = checkPublish(d, { pack: true })
  assert.deepEqual(r.errors, [])
  assert.ok(r.checks.some((c) => c.status === 'ok' && c.name === 'npm pack --dry-run'))
  assert.ok(r.checks.some((c) => c.status === 'ok' && c.name === 'tarball 含入口文件'))
  assert.equal(existsSync(marker), false, '--pack 绝不能执行 prepack/prepare 脚本')
})

test('字符串形式的 bin 也执行同样的 shebang 检查', () => {
  const r = checkPublish(makeBinPackage('src/cli.mjs', '// no shebang', true))
  assert.ok(r.errors.some((x) => x.includes('缺少 node shebang')))
})

// —— client 产物按声明路径解析（与 dsh-plugin-compat 的 clientEntryPath 同一真源）——
function makeClientPackage({ exports, dshClient = { platform: 'web' }, files = [] } = {}) {
  const d = mkdtempSync(join(tmpdir(), 'pc-client-'))
  mkdirSync(join(d, 'lib'), { recursive: true })
  const pj = {
    name: 'x-plugin',
    version: '0.1.0',
    private: false,
    license: 'MIT',
    description: 'x',
    repository: { type: 'git', url: 'https://github.com/a/b' },
    exports,
    files,
    dsh: { bundle: { patch: './cordis.patch.yml' }, client: dshClient },
  }
  writeFileSync(join(d, 'package.json'), JSON.stringify(pj))
  writeFileSync(join(d, 'cordis.patch.yml'), '- insert: []\n')
  return d
}

test('client 入口是 lib/client.js 字符串时按声明路径通过（不再死查根 client.js）', () => {
  const d = makeClientPackage({
    exports: { '.': './index.js', './client': './lib/client.js' },
    files: ['index.js', 'lib/client.js', 'cordis.patch.yml'],
  })
  writeFileSync(join(d, 'index.js'), 'export function apply() {}\n')
  writeFileSync(join(d, 'lib', 'client.js'), '// client\n')
  const r = checkPublish(d)
  assert.deepEqual(r.errors, [])
  assert.ok(
    r.checks.some(
      (c) => c.status === 'ok' && c.name === 'client 产物' && c.detail === 'lib/client.js',
    ),
  )
})

test('client 入口是条件对象（{ default }）时按声明路径通过', () => {
  const d = makeClientPackage({
    exports: { '.': './index.js', './client': { default: './lib/client.js' } },
    files: ['index.js', 'lib/client.js', 'cordis.patch.yml'],
  })
  writeFileSync(join(d, 'index.js'), 'export function apply() {}\n')
  writeFileSync(join(d, 'lib', 'client.js'), '// client\n')
  assert.deepEqual(checkPublish(d).errors, [])
})

test('声明了 client 但产物缺失：报"client 产物缺失"且 detail 指向声明路径', () => {
  const d = makeClientPackage({
    exports: { '.': './index.js', './client': './lib/client.js' },
    files: ['index.js', 'cordis.patch.yml'],
  })
  writeFileSync(join(d, 'index.js'), 'export function apply() {}\n')
  const r = checkPublish(d)
  const miss = r.checks.find((c) => c.status === 'error' && c.name.includes('client 产物缺失'))
  assert.ok(miss, '应报 client 产物缺失')
  assert.equal(miss.detail, 'lib/client.js')
  assert.equal(r.errors.includes('client 产物缺失（UI 不显示）'), true)
})

test('只声明 dsh.client、无 exports["./client"] 时回退根 client.js', () => {
  const d = makeClientPackage({
    exports: { '.': './index.js' },
    files: ['index.js', 'client.js', 'cordis.patch.yml'],
  })
  writeFileSync(join(d, 'index.js'), 'export function apply() {}\n')
  writeFileSync(join(d, 'client.js'), '// client\n')
  const r = checkPublish(d)
  assert.deepEqual(r.errors, [])
  assert.ok(r.checks.some((c) => c.status === 'ok' && c.name === 'client 产物 client.js'))
})
