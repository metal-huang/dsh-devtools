import test from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  existsSync,
  chmodSync,
  rmSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startInstance, killActiveInstances } from '../src/index.mjs'

/** 造一个假 dsh：--dump-config 建 profile 后成功退出；其余情况写 pidFile 并静默挂起（永不打印 URL）。 */
function makeFake() {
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
  const p = join(home, 'profiles', 'e2e')
  mkdirSync(p, { recursive: true })
  writeFileSync(join(p, 'package.json'), '{"name":"e2e","dsh":{"profile":{"bundles":[]}}}')
  process.exit(0)
}
writeFileSync(${JSON.stringify(pidFile)}, String(process.pid))
setInterval(() => {}, 1000)
`,
  )
  let dshCli
  if (process.platform === 'win32') {
    dshCli = join(base, 'fake-dsh.cmd')
    writeFileSync(dshCli, '@echo off\r\nnode "%~dp0fake-dsh.mjs" %*\r\n')
  } else {
    dshCli = join(base, 'fake-dsh.sh')
    writeFileSync(dshCli, '#!/bin/sh\nexec node "$(dirname "$0")/fake-dsh.mjs" "$@"\n')
    chmodSync(dshCli, 0o755)
  }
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
