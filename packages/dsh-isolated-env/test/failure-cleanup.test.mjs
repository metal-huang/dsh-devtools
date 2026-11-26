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
import { startInstance } from '../src/index.mjs'

test('启动失败（超时）会回收子进程，且不删调用方 home', { timeout: 30000 }, async () => {
  const base = mkdtempSync(join(tmpdir(), 'iso-fail-'))
  try {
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

    let threw = false
    try {
      await startInstance({ plugin, home, dshCli, timeoutMs: 1200 })
    } catch {
      threw = true
    }
    assert.equal(threw, true, '启动应超时抛错')
    await new Promise((r) => setTimeout(r, 1200))
    assert.equal(existsSync(pidFile), true, '假 dsh 应曾启动并写 pid')
    const pid = Number(readFileSync(pidFile, 'utf8'))
    let alive = true
    try {
      process.kill(pid, 0)
    } catch {
      alive = false
    }
    assert.equal(alive, false, '启动失败后子进程必须已被回收')
    assert.equal(existsSync(home), true, '调用方传入的 home 不能被删')
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})
