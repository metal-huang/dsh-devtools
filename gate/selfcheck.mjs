// 狗粮自检：用我们自己的 dsh-plugin-publish-check 逐包体检（导出给 CI/本地自检）。
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { ROOT } from './lib.mjs'

/** 把子进程异常转成明确的门禁错误；进程成功时才看输出里的检查错误。 */
export function checkProcessFailure(result) {
  if (result.error) return `启动失败: ${result.error.message || result.error}`
  if (result.signal) return `异常终止: signal=${result.signal}`
  if (result.status !== 0) return `异常退出: status=${String(result.status)}`
  return null
}

/** 逐包运行 publish-check；返回应使用的进程退出码。spawn/log 可注入，便于故障回归测试。 */
export function runSelfcheck({ spawn = spawnSync, log = console.log } = {}) {
  const pc = join(
    ROOT,
    'packages',
    'dsh-plugin-publish-check',
    'bin',
    'dsh-plugin-publish-check.mjs',
  )
  const dirs = readdirSync(join(ROOT, 'packages'), { withFileTypes: true }).filter((e) =>
    e.isDirectory(),
  )
  let bad = 0
  for (const d of dirs) {
    const dir = join('packages', d.name)
    const r = spawn(process.execPath, [pc, 'check', '--dir', dir], {
      cwd: ROOT,
      encoding: 'utf8',
    })
    const out = (r.stdout || '') + (r.stderr || '')
    const processFailure = checkProcessFailure(r)
    const errs = (out.match(/✗/g) || []).length
    if (processFailure) {
      bad++
      log(`${d.name}: 执行失败（${processFailure}）`)
      if (out.trim()) log(out.trim().split('\n').slice(-12).join('\n'))
    } else {
      log(`${d.name}: errors=${errs}`)
      if (errs > 0) {
        bad++
        log(
          out
            .split('\n')
            .filter((l) => l.includes('✗'))
            .join('\n'),
        )
      }
    }
  }
  log(bad ? `\nselfcheck FAIL: ${bad} package(s) with errors` : '\nselfcheck ok')
  return bad ? 1 : 0
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = runSelfcheck()
}
