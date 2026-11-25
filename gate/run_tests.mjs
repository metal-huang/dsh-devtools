// 运行所有包的 node:test 测试文件（packages/*/test/*.test.{mjs,js}）。
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { ROOT } from './lib.mjs'

const pkgRoot = join(ROOT, 'packages')
const files = []
for (const d of readdirSync(pkgRoot, { withFileTypes: true })) {
  if (!d.isDirectory()) continue
  const t = join(pkgRoot, d.name, 'test')
  try {
    for (const f of readdirSync(t)) if (/\.test\.(mjs|js)$/.test(f)) files.push(join(t, f))
  } catch {}
}
if (!files.length) {
  console.log('test: no package test files')
  process.exit(0)
}
console.log(`test: ${files.length} file(s)`)
const r = spawnSync(process.execPath, ['--test', ...files], { stdio: 'inherit' })
process.exit(r.status ?? 1)
