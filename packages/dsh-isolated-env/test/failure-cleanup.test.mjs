import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isolateProcessTemp, writeFakeDshShim } from '../../../gate/test-fixtures.mjs'

after(isolateProcessTemp('iso-failure-test-'))
const { startInstance, killActiveInstances, acquireSlot } = await import('../src/index.mjs')

/** 造一个假 dsh：--dump-config 建 profile；ready=true 时打印 URL，否则静默挂起。 */
function makeFake(ready = false, failAndCorruptMarker = false) {
  const base = mkdtempSync(join(tmpdir(), 'iso-fail-'))
  const pidFile = join(base, 'child.pid')
  const fakeJs = join(base, 'fake-dsh.mjs')
  writeFileSync(
    fakeJs,
    `import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const a = process.argv.slice(2)
const home = process.env.DSH_HOME
if (a.includes('--dump-config')) {
  if (${JSON.stringify(failAndCorruptMarker)}) {
    writeFileSync(join(home, '.dsh-isolated-env-owner.json'), '{bad json')
    process.exit(7)
  }
  const p = join(home, 'profiles', 'e2e')
  mkdirSync(p, { recursive: true })
  writeFileSync(join(p, 'package.json'), '{"name":"e2e","dsh":{"profile":{"bundles":[]}}}')
  process.exit(0)
}
writeFileSync(${JSON.stringify(pidFile)}, String(process.pid))
if (${JSON.stringify(ready)}) console.log('dsh web: http://127.0.0.1:12345/?token=test')
setInterval(() => {}, 1000)
`,
  )
  const dshCli = writeFakeDshShim(base)
  const plugin = join(base, 'plugin')
  mkdirSync(plugin, { recursive: true })
  writeFileSync(join(plugin, 'package.json'), JSON.stringify({ name: '@local/fake' }))
  const home = join(base, 'caller-home')
  return { base, pidFile, dshCli, plugin, home }
}

async function waitFor(fn, ms = 5000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (fn()) return true
    await new Promise((r) => setTimeout(r, 100))
  }
  return false
}

function pidAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

test('启动失败（超时）会回收子进程，且不删调用方 home', { timeout: 30000 }, async () => {
  const f = makeFake()
  try {
    let threw = false
    try {
      await startInstance({ plugin: f.plugin, home: f.home, dshCli: f.dshCli, timeoutMs: 1200 })
    } catch {
      threw = true
    }
    assert.equal(threw, true, '启动应超时抛错')
    await new Promise((r) => setTimeout(r, 1200))
    assert.equal(existsSync(f.pidFile), true, '假 dsh 应曾启动并写 pid')
    assert.equal(
      pidAlive(Number(readFileSync(f.pidFile, 'utf8'))),
      false,
      '启动失败后子进程必须已被回收',
    )
    assert.equal(existsSync(f.home), true, '调用方传入的 home 不能被删')
  } finally {
    rmSync(f.base, { recursive: true, force: true })
  }
})

test(
  '启动在途时 killActiveInstances 能回收（SIGINT 窗口，P1 回归）',
  { timeout: 30000 },
  async () => {
    const f = makeFake()
    try {
      const pending = startInstance({
        plugin: f.plugin,
        home: f.home,
        dshCli: f.dshCli,
        timeoutMs: 8000,
      }).then(
        () => 'resolved',
        () => 'rejected',
      )
      assert.equal(await waitFor(() => existsSync(f.pidFile)), true, '假 dsh 应已启动')
      const pid = Number(readFileSync(f.pidFile, 'utf8'))
      await killActiveInstances()
      assert.equal(await pending, 'rejected', '在途实例被 kill 后 startInstance 应 reject')
      await new Promise((r) => setTimeout(r, 800))
      assert.equal(pidAlive(pid), false, 'killActiveInstances 后子进程必须已死')
      assert.equal(existsSync(f.home), true, '调用方传入的 home 不能被删')
    } finally {
      rmSync(f.base, { recursive: true, force: true })
    }
  },
)

test('启动清理也抛错时汇总原错误并释放槽', { timeout: 15000 }, async () => {
  const f = makeFake(false, true)
  try {
    await assert.rejects(
      () => startInstance({ plugin: f.plugin, dshCli: f.dshCli, timeoutMs: 3000 }),
      (error) => {
        assert.match(error.message, /创建 profile 失败\(code=7\)/)
        assert.equal(error instanceof AggregateError, true)
        assert.equal(error.errors.length, 2, '原启动错误与 marker 清理错误都应保留')
        return true
      },
    )
    // 若 catch 被清理异常打断，slot-0 仍记录本进程活 PID，这里必然超时。
    const release = await acquireSlot({ slots: 1, timeoutMs: 500, pollMs: 20 })
    await release()
  } finally {
    rmSync(f.base, { recursive: true, force: true })
  }
})

test(
  'stop 清理抛错仍释放槽；killActiveInstances 收集错误并继续后续 child',
  { timeout: 30000 },
  async () => {
    const firstFixture = makeFake(true)
    const secondFixture = makeFake(true)
    let first
    let second
    try {
      first = await startInstance({
        plugin: firstFixture.plugin,
        dshCli: firstFixture.dshCli,
        timeoutMs: 5000,
        maxParallel: 2,
      })
      second = await startInstance({
        plugin: secondFixture.plugin,
        dshCli: secondFixture.dshCli,
        timeoutMs: 5000,
        maxParallel: 2,
      })
      writeFileSync(join(first.dshHome, '.dsh-isolated-env-owner.json'), '{bad json')

      const results = await killActiveInstances()
      assert.equal(results.length, 2)
      assert.equal(results[0].removed, false)
      assert.match(results[0].error, /marker/)
      assert.equal(results[1].removed, true, '第一项清理失败不得阻断第二项')
      assert.equal(existsSync(second.dshHome), false)

      await assert.rejects(() => first.stop(), /marker/)
      const secondStop = await second.stop()
      assert.equal(secondStop.skipped, true)
      assert.equal(secondStop.reason, 'missing')

      // 两个已返回实例的 stop 都必须释放槽；即使第一个 cleanup 抛错也不能占用 slot-0。
      const releaseFirst = await acquireSlot({ slots: 2, timeoutMs: 500, pollMs: 20 })
      const releaseSecond = await acquireSlot({ slots: 2, timeoutMs: 500, pollMs: 20 })
      await releaseFirst()
      await releaseSecond()
    } finally {
      if (first) await first.stop().catch(() => {})
      if (second) await second.stop().catch(() => {})
      await killActiveInstances()
      if (first) rmSync(first.dshHome, { recursive: true, force: true })
      if (second) rmSync(second.dshHome, { recursive: true, force: true })
      rmSync(firstFixture.base, { recursive: true, force: true })
      rmSync(secondFixture.base, { recursive: true, force: true })
    }
  },
)
