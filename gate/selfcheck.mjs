// 狗粮自检：用我们自己的 dsh-plugin-publish-check 逐包体检（导出给 CI/本地自检）。
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { ROOT } from './lib.mjs'

const pc = join(ROOT, 'packages', 'dsh-plugin-publish-check', 'bin', 'dsh-plugin-publish-check.mjs')
const dirs = readdirSync(join(ROOT, 'packages'), { withFileTypes: true }).filter((e) => e.isDirectory())
let bad = 0
for (const d of dirs) {
  const dir = join('packages', d.name)
  const r = spawnSync(process.execPath, [pc, 'check', '--dir', dir], { cwd: ROOT, encoding: 'utf8' })
  const out = (r.stdout || '') + (r.stderr || '')
  const errs = (out.match(/✗/g) || []).length
  console.log(`${d.name}: errors=${errs}`)
  if (errs > 0) {
    bad++
    console.log(
      out
        .split('\n')
        .filter((l) => l.includes('✗'))
        .join('\n'),
    )
  }
}
console.log(bad ? `\nselfcheck FAIL: ${bad} package(s) with errors` : '\nselfcheck ok')
process.exit(bad ? 1 : 0)
