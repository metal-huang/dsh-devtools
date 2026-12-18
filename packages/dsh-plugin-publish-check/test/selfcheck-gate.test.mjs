import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { checkProcessFailure, runSelfcheck } from '../../../gate/selfcheck.mjs'

const SELFCHECK_URL = new URL('../../../gate/selfcheck.mjs', import.meta.url).href
const PACKAGE_COUNT = readdirSync(new URL('../../../packages', import.meta.url), {
  withFileTypes: true,
}).filter((d) => d.isDirectory()).length

test('selfcheck 进程判定：启动失败、信号、非零/空退出码都不能算成功', () => {
  assert.match(checkProcessFailure({ error: new Error('spawn failed') }), /启动失败/)
  assert.match(checkProcessFailure({ signal: 'SIGTERM', status: null }), /SIGTERM/)
  assert.match(checkProcessFailure({ status: 9 }), /status=9/)
  assert.match(checkProcessFailure({ status: null }), /status=null/)
  assert.equal(checkProcessFailure({ status: 0 }), null)
})

test('selfcheck 子进程无输出且退出码非零时必须 FAIL，不能 errors=0 假绿', () => {
  const lines = []
  const exit = runSelfcheck({
    spawn: () => ({ status: 9, stdout: '', stderr: 'node crashed' }),
    log: (line) => lines.push(line),
  })
  assert.equal(exit, 1)
  assert.ok(lines.every((line) => !line.includes('errors=0')))
  assert.ok(lines.some((line) => line.includes('执行失败') && line.includes('status=9')))
  assert.ok(lines.some((line) => line.includes('selfcheck FAIL')))
  assert.ok(!lines.includes('\nselfcheck ok'))
})

test('真实故障注入：publish-check 子进程全部因非法 NODE_OPTIONS 崩溃，selfcheck 必须非零退出', () => {
  const script = `
    import { spawnSync } from 'node:child_process'
    import { runSelfcheck } from ${JSON.stringify(SELFCHECK_URL)}
    const crashingSpawn = (file, args, opts) => spawnSync(file, args, {
      ...opts,
      env: { ...process.env, NODE_OPTIONS: '--dsh-selfcheck-invalid-option' },
    })
    process.exitCode = runSelfcheck({ spawn: crashingSpawn })
  `
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    encoding: 'utf8',
    timeout: 30000,
  })
  const out = (r.stdout || '') + (r.stderr || '')
  assert.notEqual(r.status, 0, out)
  assert.match(out, /执行失败（异常退出: status=9）/)
  assert.match(out, new RegExp(`selfcheck FAIL: ${PACKAGE_COUNT} package\\(s\\) with errors`))
  assert.doesNotMatch(out, /selfcheck ok/)
})
