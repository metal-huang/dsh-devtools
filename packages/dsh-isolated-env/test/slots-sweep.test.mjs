import test from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdtempSync,
  rmSync,
  existsSync,
  mkdirSync,
  writeFileSync,
  readdirSync,
  chmodSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { acquireSlot, sweep, defaultSlots, OWN_PREFIXES } from '../src/index.mjs'

test('并发槽：容量受限、释放后可复用、超时报错', { timeout: 20000 }, async () => {
  const r1 = await acquireSlot({ slots: 1 })
  let got2 = false
  const p2 = acquireSlot({ slots: 1, timeoutMs: 600, pollMs: 50 }).then(() => {
    got2 = true
  })
  await p2.catch(() => {})
  assert.equal(got2, false, '槽满时应等待而非拿到')
  await r1()
  const r2 = await acquireSlot({ slots: 1, timeoutMs: 2000, pollMs: 50 })
  assert.equal(typeof r2, 'function', '释放后应能再次抢到')
  await r2()
})

test('并发槽：持有者已死则回收死槽', { timeout: 20000 }, async () => {
  const { writeFile } = await import('node:fs/promises')
  const dir = join(tmpdir(), 'dsh-e2e-slots', 'slot-0')
  mkdirSync(dir, { recursive: true })
  // 写一个不可能存活的 pid，模拟被强杀的持有者
  await writeFile(join(dir, 'owner.json'), JSON.stringify({ pid: 999999, at: Date.now() }))
  const release = await acquireSlot({ slots: 1, timeoutMs: 3000, pollMs: 50 })
  assert.equal(typeof release, 'function', '死槽应被回收后抢到')
  await release()
})

test('sweep：只清本库前缀，不动其它 dsh-* 目录；dryRun 不删', { timeout: 20000 }, async () => {
  const mine = mkdtempSync(join(tmpdir(), OWN_PREFIXES[0]))
  const other = mkdtempSync(join(tmpdir(), 'dsh-acl-'))
  try {
    const dry = await sweep({ dryRun: true })
    assert.ok(dry.removed.includes(mine.split(/[\\/]/).pop()), 'dryRun 应报告将删除')
    assert.equal(existsSync(mine), true, 'dryRun 不能真删')
    const real = await sweep()
    assert.equal(existsSync(mine), false, '实跑应删除本库前缀目录')
    assert.equal(existsSync(other), true, '不得删除非本库前缀目录')
    assert.ok(!real.removed.some((n) => n.startsWith('dsh-acl-')), '不得报告删除他人目录')
  } finally {
    rmSync(mine, { recursive: true, force: true })
    rmSync(other, { recursive: true, force: true })
  }
})

test('defaultSlots 可被环境变量覆盖', () => {
  const prev = process.env.DSH_E2E_MAX_PARALLEL
  process.env.DSH_E2E_MAX_PARALLEL = '0'
  assert.equal(defaultSlots(), 0)
  process.env.DSH_E2E_MAX_PARALLEL = '3'
  assert.equal(defaultSlots(), 3)
  if (prev === undefined) delete process.env.DSH_E2E_MAX_PARALLEL
  else process.env.DSH_E2E_MAX_PARALLEL = prev
})

test(
  'sweep 绝不删调用方指定的 home（DSH_E2E_HOME 落在本库前缀下也不删）',
  { timeout: 20000 },
  async () => {
    const userHome = mkdtempSync(join(tmpdir(), OWN_PREFIXES[0]))
    const prev = process.env.DSH_E2E_HOME
    process.env.DSH_E2E_HOME = userHome
    try {
      const r = await sweep()
      assert.equal(existsSync(userHome), true, 'DSH_E2E_HOME 属用户资产，不能被当残留删掉')
      assert.ok(!r.removed.includes(userHome.split(/[\\/]/).pop()), '不应报告删除用户 home')
      const name = userHome.split(/[\\/]/).pop()
      assert.equal(r.skippedReasons[name], 'user-home', '跳过原因应标为 user-home')
    } finally {
      if (prev === undefined) delete process.env.DSH_E2E_HOME
      else process.env.DSH_E2E_HOME = prev
      rmSync(userHome, { recursive: true, force: true })
    }
  },
)

test('用户 home 保护跨进程生效（另一个进程 sweep 也不删）', { timeout: 30000 }, async () => {
  const { spawnSync } = await import('node:child_process')
  const userHome = mkdtempSync(join(tmpdir(), OWN_PREFIXES[0]))
  writeFileSync(join(userHome, 'marker.txt'), 'keep')
  try {
    const script =
      `import { sweep } from ${JSON.stringify(new URL('../src/index.mjs', import.meta.url).href)}\n` +
      `const r = await sweep()\n` +
      `console.log(JSON.stringify({ removed: r.removed, reasons: r.skippedReasons }))\n`
    // 进程 A：带 DSH_E2E_HOME（登记用户资产）
    const a = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      encoding: 'utf8',
      env: { ...process.env, DSH_E2E_HOME: userHome },
    })
    assert.equal(a.status, 0, a.stderr)
    assert.equal(existsSync(join(userHome, 'marker.txt')), true, '进程 A 不应删用户 home')
    // 进程 B：干净环境（不带 DSH_E2E_HOME）——仍必须保护
    const env2 = { ...process.env }
    delete env2.DSH_E2E_HOME
    delete env2.DSH_HOME
    const b = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      encoding: 'utf8',
      env: env2,
    })
    assert.equal(b.status, 0, b.stderr)
    assert.equal(
      existsSync(join(userHome, 'marker.txt')),
      true,
      '另一进程也不得删用户 home（跨进程登记）',
    )
    const out = JSON.parse((b.stdout || '{}').trim().split('\n').pop())
    assert.ok(!out.removed.includes(userHome.split(/[\\/]/).pop()), '不得报告删除用户 home')
  } finally {
    rmSync(userHome, { recursive: true, force: true })
  }
})

test('准备阶段失败（linkPlugin 抛错）也必须释放槽并清自建 home', { timeout: 30000 }, async () => {
  const { startInstance } = await import('../src/index.mjs')
  const base = mkdtempSync(join(tmpdir(), 'iso-prep-'))
  try {
    // 假 dsh：dump-config 成功建 profile
    const fakeJs = join(base, 'fake.mjs')
    writeFileSync(
      fakeJs,
      `import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const a = process.argv.slice(2)
if (a.includes('--dump-config')) {
  const p = join(process.env.DSH_HOME, 'profiles', 'e2e')
  mkdirSync(p, { recursive: true })
  writeFileSync(join(p, 'package.json'), '{"name":"e2e","dsh":{"profile":{"bundles":[]}}}')
  process.exit(0)
}
setInterval(() => {}, 1000)
`,
    )
    let dshCli
    if (process.platform === 'win32') {
      dshCli = join(base, 'fake.cmd')
      writeFileSync(dshCli, '@echo off\r\nnode "%~dp0fake.mjs" %*\r\n')
    } else {
      dshCli = join(base, 'fake.sh')
      writeFileSync(dshCli, '#!/bin/sh\nexec node "$(dirname "$0")/fake.mjs" "$@"\n')
      chmodSync(dshCli, 0o755)
    }
    // 插件目录缺 package.json -> linkPlugin 读文件抛错（准备阶段失败）
    const badPlugin = join(base, 'bad-plugin')
    mkdirSync(badPlugin, { recursive: true })

    const slotsDir = join(tmpdir(), 'dsh-e2e-slots')
    const countSlots = () => {
      try {
        return readdirSync(slotsDir).filter((n) => n.startsWith('slot-')).length
      } catch {
        return 0
      }
    }
    const before = countSlots()
    let threw = false
    try {
      await startInstance({ plugin: badPlugin, dshCli, timeoutMs: 3000, maxParallel: 1 })
    } catch {
      threw = true
    }
    assert.equal(threw, true, 'linkPlugin 失败应抛错')
    // 断言"没有新增泄漏的槽"：并发测试可能留下他人活槽，用 <= before 更稳（产品要求是"自己那个槽必须释放"）。
    assert.ok(
      countSlots() <= before,
      `准备阶段失败必须释放槽（before=${before}, after=${countSlots()}）`,
    )
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})
