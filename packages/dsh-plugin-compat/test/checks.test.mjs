import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { runFileChecks } from '../src/checks.mjs'

/**
 * 造一个 profile：`p` 依赖 `pkg`，`pkg` 的 package.json 由调用方给，另外按需落文件。
 * @param {object} pkgPj 被测包的 package.json 内容
 * @param {string[]} files 额外要创建的文件（相对被测包根）
 */
function makeProfile(pkgPj, files = []) {
  const prof = mkdtempSync(join(tmpdir(), 'compat-prof-'))
  const name = pkgPj.name
  writeFileSync(
    join(prof, 'package.json'),
    JSON.stringify({ name: 'p', dependencies: { [name]: '^1.0.0' } }),
  )
  const dir = join(prof, 'node_modules', name)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'package.json'), JSON.stringify(pkgPj))
  for (const f of files) {
    const abs = join(dir, f)
    mkdirSync(dirname(abs), { recursive: true })
    writeFileSync(abs, 'export const x = 1\n')
  }
  return prof
}

const PATCH = { dsh: { bundle: { patch: './cordis.patch.yml' } } }
const patchFile = 'cordis.patch.yml'

test('profile 里的库/工具包（无 dsh.bundle）不应误报 client', () => {
  const prof = makeProfile({ name: 'lib-x', version: '1.0.0', exports: { '.': './index.js' } }, [
    'index.js',
  ])
  assert.deepEqual(runFileChecks(prof).issues, [])
})

test('bundle 插件 exports["."] 指向 host 入口时不应误报 client', () => {
  const prof = makeProfile(
    { name: 'bp', version: '1.0.0', exports: { '.': './index.js' }, ...PATCH },
    ['index.js', patchFile],
  )
  assert.deepEqual(runFileChecks(prof).issues, [], '不应把 exports["."] 当 client 声明')
})

test('client 产物在 lib/client.js（真实插件常见布局）不应误报', () => {
  const prof = makeProfile(
    {
      name: 'bp',
      version: '1.0.0',
      exports: { '.': './lib/index.js', './client': { default: './lib/client.js' } },
      ...PATCH,
    },
    ['lib/index.js', 'lib/client.js', patchFile],
  )
  assert.deepEqual(runFileChecks(prof).issues, [], '应按 exports["./client"] 声明的路径检查')
})

test('声明了 client 但产物确实缺失 -> 应报缺失', () => {
  const prof = makeProfile(
    {
      name: 'bp',
      version: '1.0.0',
      exports: { '.': './index.js', './client': './client.js' },
      ...PATCH,
    },
    ['index.js', patchFile],
  )
  assert.ok(runFileChecks(prof).issues.some((x) => x.includes('client 产物缺失')))
})
