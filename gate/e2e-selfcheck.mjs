// 自举 e2e：用我们自己的 scaffold -> build -> e2e 跑一个临时插件，形成闭环（吃自己的狗粮）。
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { ROOT } from './lib.mjs'

const scaffold = join(
  ROOT,
  'packages',
  'dsh-plugin-scaffold-kit',
  'bin',
  'dsh-plugin-scaffold-kit.mjs',
)
const e2e = join(ROOT, 'packages', 'dsh-plugin-e2e', 'bin', 'dsh-plugin-e2e.mjs')
const dir = mkdtempSync(join(tmpdir(), 'e2e-selfcheck-'))
const run = (args, opts = {}) =>
  spawnSync(process.execPath, args, { cwd: ROOT, stdio: 'inherit', ...opts })

let ok = false
try {
  if (
    run([scaffold, 'init', '--dir', dir, '--name', '@local/e2e-selfcheck', '--force']).status !== 0
  )
    throw new Error('scaffold failed')
  if (run([join(dir, 'build.mjs')], { cwd: dir }).status !== 0) throw new Error('build failed')
  const channel =
    process.env.DSH_E2E_CHANNEL || (process.platform === 'win32' ? 'msedge' : 'chromium')
  if (run([e2e, 'run', '--config', join(dir, 'e2e.config.mjs'), '--channel', channel]).status !== 0)
    throw new Error('e2e run failed')
  ok = true
} catch (e) {
  console.error('e2e-selfcheck error:', e.message)
} finally {
  if (ok) rmSync(dir, { recursive: true, force: true })
  else console.error('e2e-selfcheck artifacts kept:', dir)
}
console.log(ok ? 'e2e-selfcheck ok' : 'e2e-selfcheck FAIL')
process.exit(ok ? 0 : 1)
