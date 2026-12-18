import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { isolateProcessTemp, normalizeHomePath } from '../../../gate/test-fixtures.mjs'

after(isolateProcessTemp('iso-runtime-safety-'))
const {
  acquireSlot,
  createTempHome,
  registerUserHome,
  removeTempLink,
  resetSlots,
  safeRemoveHome,
  sweep,
} = await import('../src/index.mjs')

const CLEAN_BIN = fileURLToPath(new URL('../bin/dsh-isolated-env.mjs', import.meta.url))
const SLOT_ROOT = join(tmpdir(), 'dsh-e2e-slots')
const baseName = (path) => path.split(/[\\/]/).pop()
const oldEnough = (path) => {
  const old = new Date(Date.now() - 2 * 60 * 60 * 1000)
  utimesSync(path, old, old)
}
const cleanCli = (args) =>
  spawnSync(process.execPath, [CLEAN_BIN, 'clean', ...args], {
    env: process.env,
    encoding: 'utf8',
  })

test('槽代际：旧 release/setHome 不得删除或改写换主后的 slot，失败创建也按代际回收', async () => {
  const first = await acquireSlot({ slots: 1, timeoutMs: 1000, pollMs: 20 })
  let second
  const firstHome = await createTempHome('first')
  const secondHome = await createTempHome('second')
  try {
    const firstOwner = JSON.parse(readFileSync(join(first.slotDir, 'owner.json'), 'utf8'))
    assert.equal(typeof firstOwner.token, 'string')
    writeFileSync(join(first.slotDir, 'owner.json'), JSON.stringify({ ...firstOwner, pid: 999999 }))
    second = await acquireSlot({ slots: 1, timeoutMs: 2000, pollMs: 20 })
    const secondOwner = JSON.parse(readFileSync(join(second.slotDir, 'owner.json'), 'utf8'))
    assert.notEqual(secondOwner.token, firstOwner.token)

    await first()
    assert.equal(existsSync(second.slotDir), true, '旧 release 不得删新槽主')
    await second.setHome(secondHome)
    await assert.rejects(() => first.setHome(firstHome), /已换主/)
    const afterOldUpdate = JSON.parse(readFileSync(join(second.slotDir, 'owner.json'), 'utf8'))
    assert.equal(afterOldUpdate.token, secondOwner.token)
    assert.equal(afterOldUpdate.home, secondHome)

    const beforeFailure = readdirSync(SLOT_ROOT).filter((name) =>
      name.startsWith('slot-unlimited-'),
    )
    await assert.rejects(() => acquireSlot({ slots: 0, home: 1n }), TypeError)
    assert.deepEqual(
      readdirSync(SLOT_ROOT).filter((name) => name.startsWith('slot-unlimited-')),
      beforeFailure,
      'owner 序列化失败不得遗留 unlimited 槽',
    )
  } finally {
    await first()
    if (second) await second()
    await safeRemoveHome(firstHome, { reason: 'slot-generation-test' })
    await safeRemoveHome(secondHome, { reason: 'slot-generation-test' })
  }
})

test(
  '旧格式活 PID 的 slot/registry 即使超龄且无 token 也只能竞争超时',
  { timeout: 20000 },
  async () => {
    const release = await acquireSlot({ slots: 1, timeoutMs: 1000, pollMs: 20 })
    const home = await createTempHome('registry')
    const lock = join(SLOT_ROOT, 'user-homes.json.lock')
    try {
      const slotOwnerFile = join(release.slotDir, 'owner.json')
      const slotOwner = JSON.parse(readFileSync(slotOwnerFile, 'utf8'))
      writeFileSync(slotOwnerFile, JSON.stringify({ pid: slotOwner.pid, at: 0 }))
      oldEnough(release.slotDir)
      await assert.rejects(
        () => acquireSlot({ slots: 1, timeoutMs: 120, pollMs: 20 }),
        /等待并发槽超时/,
      )
      assert.deepEqual(JSON.parse(readFileSync(slotOwnerFile, 'utf8')), {
        pid: slotOwner.pid,
        at: 0,
      })
      await assert.rejects(() => resetSlots(), /仍有活 PID/)
      assert.equal(existsSync(release.slotDir), true, 'reset 也不得回收旧格式活槽')

      mkdirSync(lock)
      writeFileSync(join(lock, 'owner.json'), JSON.stringify({ pid: process.pid, at: 0 }))
      oldEnough(lock)
      await assert.rejects(() => registerUserHome(home), /等待用户 home 登记锁超时/)
      assert.deepEqual(JSON.parse(readFileSync(join(lock, 'owner.json'), 'utf8')), {
        pid: process.pid,
        at: 0,
      })
    } finally {
      await release()
      // 旧格式没有本 release 的 token，安全 release 会拒绝；测试显式清掉自建夹具。
      rmSync(release.slotDir, { recursive: true, force: true })
      rmSync(lock, { recursive: true, force: true })
      await safeRemoveHome(home, { reason: 'live-owner-test' })
    }
  },
)

test('owner 非 ENOENT 读错误必须保留现场，acquire/reset 都不得回收', async () => {
  const dir = join(SLOT_ROOT, 'slot-0')
  const ownerPath = join(dir, 'owner.json')
  // readFile(目录) 在各平台稳定产生 EISDIR/EPERM 等非 ENOENT 错误，不依赖权限位或竞态。
  mkdirSync(ownerPath, { recursive: true })
  writeFileSync(join(ownerPath, 'keep.txt'), 'keep')
  oldEnough(dir)
  try {
    await assert.rejects(
      () => acquireSlot({ slots: 1, timeoutMs: 120, pollMs: 20 }),
      /等待并发槽超时/,
    )
    assert.equal(readFileSync(join(ownerPath, 'keep.txt'), 'utf8'), 'keep')

    const result = await resetSlots()
    assert.deepEqual(
      { scanned: result.scanned, reclaimed: result.reclaimed, retained: result.retained },
      { scanned: 1, reclaimed: 0, retained: 1 },
    )
    assert.equal(readFileSync(join(ownerPath, 'keep.txt'), 'utf8'), 'keep')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('reset 只处理死/超龄 slot，保留登记、registry 锁/tmp，并拒绝任何活 PID', async () => {
  const live = await acquireSlot({ slots: 1, timeoutMs: 1000, pollMs: 20 })
  const registry = join(SLOT_ROOT, 'user-homes.json')
  const registryTmp = registry + '.owner-test.tmp'
  const lock = join(SLOT_ROOT, 'user-homes.json.lock')
  const dead = join(SLOT_ROOT, 'slot-1')
  const oldOrphan = join(SLOT_ROOT, 'slot-2')
  const youngOrphan = join(SLOT_ROOT, 'slot-3')
  mkdirSync(dead)
  mkdirSync(oldOrphan)
  mkdirSync(youngOrphan)
  writeFileSync(join(dead, 'owner.json'), JSON.stringify({ pid: 999999, at: 0 }))
  writeFileSync(join(oldOrphan, 'owner.json'), '{bad json')
  oldEnough(oldOrphan)
  writeFileSync(registry, '[]')
  writeFileSync(registryTmp, 'keep')
  mkdirSync(lock)
  writeFileSync(
    join(lock, 'owner.json'),
    JSON.stringify({ pid: process.pid, at: Date.now(), token: 'registry' + '-reset' }),
  )
  try {
    await assert.rejects(() => resetSlots(), /仍有活 PID/)
    assert.equal(existsSync(dead), true, '发现活槽时整个 reset 必须先拒绝')
    await live()
    const result = await resetSlots()
    assert.deepEqual(
      { scanned: result.scanned, reclaimed: result.reclaimed, retained: result.retained },
      { scanned: 3, reclaimed: 2, retained: 1 },
    )
    assert.equal(existsSync(dead), false)
    assert.equal(existsSync(oldOrphan), false)
    assert.equal(existsSync(youngOrphan), true)
    assert.equal(readFileSync(registry, 'utf8'), '[]')
    assert.equal(readFileSync(registryTmp, 'utf8'), 'keep')
    assert.equal(existsSync(join(lock, 'owner.json')), true)
  } finally {
    await live()
    rmSync(youngOrphan, { recursive: true, force: true })
    rmSync(lock, { recursive: true, force: true })
    rmSync(registry, { force: true })
    rmSync(registryTmp, { force: true })
  }
})

test('registry 死 owner 回收后成功释放锁，登记写入保留并集', async () => {
  const first = await createTempHome('uniona')
  const second = await createTempHome('unionb')
  const registry = join(SLOT_ROOT, 'user-homes.json')
  const lock = join(SLOT_ROOT, 'user-homes.json.lock')
  mkdirSync(SLOT_ROOT, { recursive: true })
  mkdirSync(lock)
  writeFileSync(registry, JSON.stringify([normalizeHomePath(first)]))
  writeFileSync(join(lock, 'owner.json'), JSON.stringify({ pid: 999999, at: 0 }))
  try {
    await registerUserHome(second)
    const entries = JSON.parse(readFileSync(registry, 'utf8'))
    assert.deepEqual(
      new Set(entries),
      new Set([normalizeHomePath(first), normalizeHomePath(second)]),
    )
    assert.equal(existsSync(lock), false, '成功登记后必须释放自己的锁')
  } finally {
    rmSync(lock, { recursive: true, force: true })
    await safeRemoveHome(first, { reason: 'registry-union-test' })
    await safeRemoveHome(second, { reason: 'registry-union-test' })
  }
})

test('home marker：有效新目录可删；无 marker 仅显式 legacy 可删；坏 marker 始终保留', async () => {
  const owned = await createTempHome('owned')
  const marker = JSON.parse(readFileSync(join(owned, '.dsh-isolated-env-owner.json'), 'utf8'))
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(marker.formatVersion, 1)
  assert.equal(marker.pid, process.pid)
  assert.match(marker.uuid, /^[0-9a-f-]{36}$/)
  assert.equal(Number.isFinite(Date.parse(marker.createdAt)), true)
  assert.equal(marker.packageName, pkg.name)
  assert.equal(marker.packageVersion, pkg.version)
  assert.equal((await safeRemoveHome(owned)).removed, true)

  const legacy = mkdtempSync(join(tmpdir(), 'dsh-isolated-env-legacy-'))
  const corrupt = mkdtempSync(join(tmpdir(), 'dsh-isolated-env-corrupt-'))
  writeFileSync(join(legacy, 'marker.txt'), 'legacy')
  writeFileSync(join(corrupt, '.dsh-isolated-env-owner.json'), '{bad json')
  await assert.rejects(() => safeRemoveHome(legacy), /缺少/)
  await assert.rejects(() => safeRemoveHome(corrupt), /损坏/)
  await assert.rejects(() => safeRemoveHome(corrupt, { allowLegacyUnowned: true }), /损坏/)
  const dry = await safeRemoveHome(legacy, { allowLegacyUnowned: true, dryRun: true })
  assert.equal(dry.dryRun, true)
  assert.equal(existsSync(legacy), true)
  assert.equal((await safeRemoveHome(legacy, { allowLegacyUnowned: true })).removed, true)
  assert.equal(existsSync(corrupt), true)
  rmSync(corrupt, { recursive: true, force: true })
})

test('sweep 默认保留无/坏 marker 及活 PID home，回收死 PID 与无 pid 旧格式有效 marker', async () => {
  const liveOwned = await createTempHome('livepid')
  const deadOwned = await createTempHome('deadpid')
  const legacyFmt = await createTempHome('nopid')
  const deadMarkerPath = join(deadOwned, '.dsh-isolated-env-owner.json')
  const deadMarker = JSON.parse(readFileSync(deadMarkerPath, 'utf8'))
  writeFileSync(deadMarkerPath, JSON.stringify({ ...deadMarker, pid: 999999 }, null, 2))
  const legacyMarkerPath = join(legacyFmt, '.dsh-isolated-env-owner.json')
  const legacyMarker = JSON.parse(readFileSync(legacyMarkerPath, 'utf8'))
  delete legacyMarker.pid
  writeFileSync(legacyMarkerPath, JSON.stringify(legacyMarker, null, 2))

  const missing = mkdtempSync(join(tmpdir(), 'dsh-isolated-env-missing-'))
  const corrupt = mkdtempSync(join(tmpdir(), 'dsh-isolated-env-corrupt-'))
  writeFileSync(join(corrupt, '.dsh-isolated-env-owner.json'), '{bad json')
  // olderThanMs=0 不做年龄筛选；即便文件系统 mtime 略在未来也必须纳入。
  const future = new Date(Date.now() + 60000)
  utimesSync(deadOwned, future, future)
  try {
    const dry = await sweep({ dryRun: true })
    assert.ok(!dry.wouldRemove.includes(baseName(liveOwned)), '活 PID marker 不得计划删除')
    assert.equal(dry.skippedReasons[baseName(liveOwned)], 'in-use')
    assert.ok(dry.wouldRemove.includes(baseName(deadOwned)))
    assert.ok(dry.wouldRemove.includes(baseName(legacyFmt)))
    assert.ok(!dry.wouldRemove.includes(baseName(missing)))
    assert.ok(!dry.wouldRemove.includes(baseName(corrupt)))
    assert.equal(dry.skippedReasons[baseName(missing)], 'missing-owner-marker')
    assert.equal(dry.skippedReasons[baseName(corrupt)], 'invalid-owner-marker')

    const real = await sweep()
    assert.equal(existsSync(liveOwned), true, '裸调 createTempHome 活 PID 必须受 sweep 保护')
    assert.equal(real.skippedReasons[baseName(liveOwned)], 'in-use')
    assert.ok(real.removed.includes(baseName(deadOwned)))
    assert.ok(real.removed.includes(baseName(legacyFmt)))
    assert.equal(existsSync(deadOwned), false)
    assert.equal(existsSync(legacyFmt), false)
    assert.equal(existsSync(missing), true)
    assert.equal(existsSync(corrupt), true)
  } finally {
    await safeRemoveHome(liveOwned, { reason: 'live-pid-test-cleanup' })
    await safeRemoveHome(missing, { allowLegacyUnowned: true })
    rmSync(corrupt, { recursive: true, force: true })
  }
})

test('safeRemoveHome 子项遇 EBUSY 时先删子项、最后删 marker 与根目录，失败保留 owner marker', async () => {
  const { rm } = await import('node:fs/promises')
  const home = await createTempHome('ebusy')
  const locked = join(home, 'z-locked')
  const clean = join(home, 'a-clean.txt')
  const markerPath = join(home, '.dsh-isolated-env-owner.json')
  mkdirSync(locked)
  writeFileSync(join(locked, 'hold.lock'), 'busy')
  writeFileSync(clean, 'removable')

  const calls = []
  let failLocked = true
  const mockRm = async (target, opts) => {
    calls.push(target)
    if (target === locked && failLocked) {
      const err = new Error('EBUSY: resource busy or locked')
      err.code = 'EBUSY'
      throw err
    }
    return rm(target, opts)
  }

  const origErr = console.error
  console.error = () => {}
  try {
    const failed = await safeRemoveHome(home, {
      reason: 'ebusy-test',
      _rmFn: mockRm,
      _delayMs: 0,
    })
    assert.equal(failed.removed, false)
    assert.match(failed.error, /EBUSY/)
    assert.equal(existsSync(clean), false, '未锁定的兄弟子项应已清理')
    assert.equal(existsSync(markerPath), true, '子项 EBUSY 失败后必须保留 owner marker 防残留失主')
    assert.equal(calls.includes(markerPath), false, '子项未清空前绝不能尝试删除 owner marker')

    calls.length = 0
    failLocked = false
    const recovered = await safeRemoveHome(home, {
      reason: 'ebusy-recover',
      _rmFn: mockRm,
      _delayMs: 0,
    })
    assert.equal(recovered.removed, true)
    assert.equal(existsSync(home), false)
    const idxLocked = calls.indexOf(locked)
    const idxMarker = calls.indexOf(markerPath)
    const idxRoot = calls.indexOf(home)
    assert.ok(
      idxLocked >= 0 && idxMarker > idxLocked && idxRoot > idxMarker,
      '顺序必须是子项 -> marker -> 根目录',
    )
  } finally {
    console.error = origErr
    if (existsSync(home)) rmSync(home, { recursive: true, force: true })
  }
})

test('safeRemoveHome 根目录删除失败时自动恢复 owner marker，残留目录仍可被后续安全回收（P2 回归）', async () => {
  const { rm } = await import('node:fs/promises')
  const home = await createTempHome('rootfail')
  const markerPath = join(home, '.dsh-isolated-env-owner.json')
  const originalMarker = readFileSync(markerPath, 'utf8')
  writeFileSync(join(home, 'child.txt'), 'temp')

  let failRoot = true
  const mockRm = async (target, opts) => {
    if (target === home && failRoot) {
      const err = new Error('EBUSY: root directory locked')
      err.code = 'EBUSY'
      throw err
    }
    return rm(target, opts)
  }

  const origErr = console.error
  console.error = () => {}
  try {
    const failed = await safeRemoveHome(home, {
      reason: 'root-fail-test',
      _rmFn: mockRm,
      _delayMs: 0,
    })
    assert.equal(failed.removed, false)
    assert.match(failed.error, /EBUSY/)
    assert.equal(existsSync(home), true)
    assert.equal(existsSync(markerPath), true, '根目录删除失败后必须恢复 owner marker')
    assert.equal(readFileSync(markerPath, 'utf8'), originalMarker)

    // 锁释放后无需 allowLegacyUnowned，常规 safeRemoveHome 即可正常回收
    failRoot = false
    const recovered = await safeRemoveHome(home, {
      reason: 'root-fail-recover',
      _rmFn: mockRm,
      _delayMs: 0,
    })
    assert.equal(recovered.removed, true)
    assert.equal(existsSync(home), false)
  } finally {
    console.error = origErr
    if (existsSync(home)) rmSync(home, { recursive: true, force: true })
  }
})

test('safeRemoveHome marker 备份读取失败时中止删除，恢复写回失败时显式上报并跨重试保留备份（R2 回归）', async () => {
  const { rm, writeFile } = await import('node:fs/promises')
  const homeReadFail = await createTempHome('markerread')
  const markerReadPath = join(homeReadFail, '.dsh-isolated-env-owner.json')
  const homeWriteFail = await createTempHome('markerwrite')
  const markerWritePath = join(homeWriteFail, '.dsh-isolated-env-owner.json')
  const originalWriteMarker = readFileSync(markerWritePath, 'utf8')

  const origErr = console.error
  const errLogs = []
  console.error = (...args) => errLogs.push(args.join(' '))
  try {
    // 1. 备份读取失败 -> 不得删掉磁盘上的 marker
    let rmCalledOnMarker = false
    const resRead = await safeRemoveHome(homeReadFail, {
      reason: 'marker-read-fail',
      _readFileFn: async () => {
        const err = new Error('EACCES: cannot read marker backup')
        err.code = 'EACCES'
        throw err
      },
      _rmFn: async (target, opts) => {
        if (target === markerReadPath) rmCalledOnMarker = true
        return rm(target, opts)
      },
      _delayMs: 0,
    })
    assert.equal(resRead.removed, false)
    assert.match(resRead.error, /EACCES/)
    assert.equal(rmCalledOnMarker, false, '备份读取失败时严禁删除 marker')
    assert.equal(existsSync(markerReadPath), true)

    // 2. 第 1 次恢复写回失败 -> 显式上报错误；跨重试保留内存备份，第 2 次恢复成功写回
    let writeAttempts = 0
    const resWrite = await safeRemoveHome(homeWriteFail, {
      reason: 'marker-restore-fail',
      _rmFn: async (target, opts) => {
        if (target === homeWriteFail) {
          const err = new Error('EBUSY: root locked')
          err.code = 'EBUSY'
          throw err
        }
        return rm(target, opts)
      },
      _writeFileFn: async (target, data, enc) => {
        writeAttempts += 1
        if (writeAttempts === 1) {
          const err = new Error('EPERM: transient restore failure')
          err.code = 'EPERM'
          throw err
        }
        return writeFile(target, data, enc)
      },
      _delayMs: 0,
    })
    assert.equal(resWrite.removed, false)
    assert.ok(
      errLogs.some((l) => l.includes('恢复 .dsh-isolated-env-owner.json 失败')),
      '恢复失败必须显式打日志上报',
    )
    assert.equal(existsSync(markerWritePath), true, '跨重试保留备份后应成功写回 marker')
    assert.equal(readFileSync(markerWritePath, 'utf8'), originalWriteMarker)

    // 3. 恢复前 stat 遇到非 ENOENT 错误（如 EACCES）不得静默跳过，必须显式记日志并合并报错
    const homeStatFail = await createTempHome('markerstat')
    try {
      const resStat = await safeRemoveHome(homeStatFail, {
        reason: 'marker-stat-fail',
        _rmFn: async (target, opts) => {
          if (target === homeStatFail) {
            const err = new Error('EBUSY: root locked')
            err.code = 'EBUSY'
            throw err
          }
          return rm(target, opts)
        },
        _statFn: async () => {
          const err = new Error('EACCES: stat permission denied')
          err.code = 'EACCES'
          throw err
        },
        _delayMs: 0,
      })
      assert.equal(resStat.removed, false)
      assert.match(resStat.error, /EACCES/)
      assert.ok(
        errLogs.some((l) => l.includes('核对目录状态以恢复 .dsh-isolated-env-owner.json 失败')),
        'stat 非 ENOENT 失败必须显式上报',
      )
    } finally {
      if (existsSync(homeStatFail)) rmSync(homeStatFail, { recursive: true, force: true })
    }
  } finally {
    console.error = origErr
    if (existsSync(homeReadFail)) rmSync(homeReadFail, { recursive: true, force: true })
    if (existsSync(homeWriteFail)) rmSync(homeWriteFail, { recursive: true, force: true })
  }
})

test('legacy CLI dry-run 可预览，真删需 yes+正年龄，并保留 registered/active/.git/坏 marker', async () => {
  const legacy = mkdtempSync(join(tmpdir(), 'dsh-isolated-env-legacy-'))
  const corrupt = mkdtempSync(join(tmpdir(), 'dsh-isolated-env-corrupt-'))
  const registered = mkdtempSync(join(tmpdir(), 'dsh-isolated-env-registered-'))
  const active = mkdtempSync(join(tmpdir(), 'dsh-isolated-env-active-'))
  const git = mkdtempSync(join(tmpdir(), 'dsh-isolated-env-git-'))
  writeFileSync(join(corrupt, '.dsh-isolated-env-owner.json'), '{bad json')
  mkdirSync(join(git, '.git'))
  await registerUserHome(registered)
  const release = await acquireSlot({ slots: 1, timeoutMs: 1000, pollMs: 20 })
  await release.setHome(active)
  for (const dir of [legacy, corrupt, registered, active, git]) oldEnough(dir)
  try {
    const dry = cleanCli(['--legacy', '--dry-run'])
    assert.equal(dry.status, 0, dry.stderr)
    assert.match(dry.stdout, new RegExp(baseName(legacy)))
    assert.ok(!dry.stdout.includes('已清理: 1 个'))
    for (const dir of [legacy, corrupt, registered, active, git])
      assert.equal(existsSync(dir), true)

    assert.equal(cleanCli(['--legacy', '--older-than', '1']).status, 2)
    assert.equal(cleanCli(['--legacy', '--yes']).status, 2)
    assert.equal(existsSync(legacy), true)

    const real = cleanCli(['--legacy', '--yes', '--older-than', '1'])
    assert.equal(real.status, 0, real.stderr)
    assert.equal(existsSync(legacy), false)
    assert.equal(existsSync(corrupt), true)
    assert.equal(existsSync(registered), true)
    assert.equal(existsSync(active), true)
    assert.equal(existsSync(git), true)
    assert.match(real.stdout, /invalid-owner-marker=1/)
    assert.match(real.stdout, /user-home=1/)
    assert.match(real.stdout, /in-use=1/)
    assert.match(real.stdout, /git-repository=1/)
  } finally {
    await release()
    await safeRemoveHome(registered, { allowLegacyUnowned: true })
    await safeRemoveHome(active, { allowLegacyUnowned: true })
    rmSync(corrupt, { recursive: true, force: true })
    rmSync(git, { recursive: true, force: true })
  }
})

test('clean 对 error 返回非零；预期 missing-marker skip 不算失败', () => {
  const missing = mkdtempSync(join(tmpdir(), 'dsh-isolated-env-missing-'))
  const badFile = join(tmpdir(), 'dsh-isolated-env-not-a-directory')
  try {
    const skipped = cleanCli([])
    assert.equal(skipped.status, 0, skipped.stderr)
    assert.match(skipped.stdout, /missing-owner-marker=1/)
    writeFileSync(badFile, 'not a directory')
    const failed = cleanCli([])
    assert.equal(failed.status, 1)
    assert.match(failed.stdout, /error=1/)
    assert.equal(existsSync(badFile), true)
  } finally {
    rmSync(missing, { recursive: true, force: true })
    rmSync(badFile, { force: true })
  }
})

test('removeTempLink 只 unlink 链接或 rmdir 空占位，拒绝文件/非空目录/根与越界', async () => {
  const home = await createTempHome('links')
  const profile = join(home, 'profiles', 'e2e')
  const links = join(profile, 'node_modules', '@local')
  mkdirSync(links, { recursive: true })
  const target = join(home, 'target')
  mkdirSync(target)
  writeFileSync(join(target, 'keep.txt'), 'keep')
  const link = join(links, 'plugin')
  symlinkSync(target, link, process.platform === 'win32' ? 'junction' : 'dir')
  await removeTempLink(link, profile)
  assert.equal(existsSync(link), false)
  assert.equal(readFileSync(join(target, 'keep.txt'), 'utf8'), 'keep')

  const file = join(profile, 'ordinary.txt')
  writeFileSync(file, 'keep')
  await assert.rejects(() => removeTempLink(file, profile), /不是 symlink/)
  assert.equal(readFileSync(file, 'utf8'), 'keep')
  const nonEmpty = join(profile, 'real-directory')
  mkdirSync(nonEmpty)
  writeFileSync(join(nonEmpty, 'keep.txt'), 'keep')
  await assert.rejects(() => removeTempLink(nonEmpty, profile), /非空真实目录/)
  assert.equal(readFileSync(join(nonEmpty, 'keep.txt'), 'utf8'), 'keep')
  const empty = join(profile, 'empty-placeholder')
  mkdirSync(empty)
  await removeTempLink(empty, profile)
  assert.equal(existsSync(empty), false)
  await assert.rejects(() => removeTempLink(profile, profile), /根目录本身/)

  const outside = mkdtempSync(join(dirname(tmpdir()), 'dsh-isolated-env-explicit-link-'))
  try {
    const outsideTarget = join(outside, 'target')
    mkdirSync(outsideTarget)
    const outsideLink = join(outside, 'plugin-link')
    symlinkSync(outsideTarget, outsideLink, process.platform === 'win32' ? 'junction' : 'dir')
    await assert.rejects(() => removeTempLink(outsideLink), /不在允许/)
    assert.equal(existsSync(outsideLink), true)
    await removeTempLink(outsideLink, outside)
    assert.equal(existsSync(outsideLink), false)
    assert.equal(existsSync(outsideTarget), true)
  } finally {
    rmSync(outside, { recursive: true, force: true })
    await safeRemoveHome(home, { reason: 'link-safety-test' })
  }
})
