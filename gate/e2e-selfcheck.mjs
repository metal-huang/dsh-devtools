// 自举 e2e 冒烟：用我们自己的 scaffold -> build -> e2e 跑一个临时插件，形成闭环（吃自己的狗粮）。
// 全程走安全路径：不设 DSH_E2E_HOME，临时目录用 createTempHome 建、safeRemoveHome 删；
// 不出现任何 Remove-Item / 手写递归强删。失败保留现场供排查，成功自动清理（受 DSH_E2E_DRY_RUN 约束）。
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { createTempHome, safeRemoveHome } from 'dsh-isolated-env'
import { ROOT } from './lib.mjs'

const scaffold = join(
  ROOT,
  'packages',
  'dsh-plugin-scaffold-kit',
  'bin',
  'dsh-plugin-scaffold-kit.mjs',
)
const e2e = join(ROOT, 'packages', 'dsh-plugin-e2e', 'bin', 'dsh-plugin-e2e.mjs')
const run = (args, opts = {}) =>
  spawnSync(process.execPath, args, { cwd: ROOT, stdio: 'inherit', ...opts })

// 临时工作目录用本库安全工厂创建：名字形如 dsh-isolated-env-tmptest-selfcheck-XXXX，落在系统临时目录下。
const dir = await createTempHome('selfcheck')

let ok = false
try {
  if (run([scaffold, 'init', '--dir', dir, '--name', '@local/e2e-smoke', '--force']).status !== 0)
    throw new Error('scaffold failed')
  if (run([join(dir, 'build.mjs')], { cwd: dir }).status !== 0) throw new Error('build failed')
  const channel =
    process.env.DSH_E2E_CHANNEL || (process.platform === 'win32' ? 'msedge' : 'chromium')
  if (run([e2e, 'run', '--config', join(dir, 'e2e.config.mjs'), '--channel', channel]).status !== 0)
    throw new Error('e2e run failed')
  ok = true
} catch (e) {
  console.error('e2e smoke error:', e.message)
} finally {
  // 成功才清理；失败保留现场（打印路径）。清理本身走 safeRemoveHome：位置断言 + 列目录 + 失败大声报。
  if (ok) await safeRemoveHome(dir, { reason: 'e2e-smoke' })
  else console.error('e2e smoke artifacts kept:', dir)
}
console.log(ok ? 'e2e smoke ok' : 'e2e smoke FAIL')
process.exit(ok ? 0 : 1)
