import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  createIsolatedTemp,
  normalizeHomePath,
  runNodeScript,
} from '../../../gate/test-fixtures.mjs'
import { OWN_PREFIXES } from '../src/index.mjs'

const INDEX_URL = new URL('../src/index.mjs', import.meta.url).href
const CLEAN_BIN = fileURLToPath(new URL('../bin/dsh-isolated-env.mjs', import.meta.url))

async function cleanSweep(env) {
  const script =
    `import { sweep } from ${JSON.stringify(INDEX_URL)}\n` +
    `const r = await sweep()\nconsole.log(JSON.stringify(r))\n`
  const { stdout } = await runNodeScript(script, env)
  return JSON.parse(stdout.trim().split('\n').pop())
}

test(
  '24 个并发登记在同进程队列与跨进程锁下全部保留，干净进程 sweep 后 marker 全存活',
  { timeout: 60000 },
  async () => {
    const f = createIsolatedTemp('iso-registry-24-')
    try {
      const homes = Array.from({ length: 24 }, () =>
        mkdtempSync(join(f.temp, OWN_PREFIXES[0] + 'registry-')),
      )
      for (const home of homes) writeFileSync(join(home, 'marker.txt'), 'keep')
      const registerScript =
        `import { registerUserHome } from ${JSON.stringify(INDEX_URL)}\n` +
        `const homes = JSON.parse(process.env.TEST_REGISTRY_HOMES)\n` +
        `await Promise.all(homes.map((home) => registerUserHome(home)))\n`

      // 6 个进程各并发 4 次：同时覆盖进程内 read→write 串行与跨进程原子锁。
      await Promise.all(
        Array.from({ length: 6 }, (_, worker) =>
          runNodeScript(registerScript, f.env, {
            TEST_REGISTRY_HOMES: JSON.stringify(homes.filter((_, i) => i % 6 === worker)),
          }),
        ),
      )

      const registry = join(f.temp, 'dsh-e2e-slots', 'user-homes.json')
      const registered = JSON.parse(readFileSync(registry, 'utf8'))
      for (const home of homes) {
        assert.ok(registered.includes(normalizeHomePath(realpathSync(home))), `登记丢失: ${home}`)
      }
      assert.equal(new Set(registered).size, 24, '24 个 home 应全部保留且无重复')

      const swept = await cleanSweep(f.env)
      for (const home of homes) {
        assert.equal(existsSync(join(home, 'marker.txt')), true, `干净进程不得删除 ${home}`)
        assert.equal(swept.skippedReasons[home.split(/[\\/]/).pop()], 'user-home')
      }
    } finally {
      rmSync(f.base, { recursive: true, force: true })
    }
  },
)

test('junction 登记与旧 registry 预置别名都在读取时保护真实目标', { timeout: 30000 }, async () => {
  const f = createIsolatedTemp('iso-registry-junction-')
  try {
    const target = mkdtempSync(join(f.temp, OWN_PREFIXES[0] + 'junction-target-'))
    const alias = join(f.temp, OWN_PREFIXES[0] + 'junction-alias')
    writeFileSync(join(target, 'marker.txt'), 'real-target')
    symlinkSync(target, alias, process.platform === 'win32' ? 'junction' : 'dir')
    const script =
      `import { registerUserHome } from ${JSON.stringify(INDEX_URL)}\n` +
      `await registerUserHome(${JSON.stringify(alias)})\n`
    await runNodeScript(script, f.env)

    const registry = join(f.temp, 'dsh-e2e-slots', 'user-homes.json')
    const registered = JSON.parse(readFileSync(registry, 'utf8'))
    assert.deepEqual(
      registered,
      [normalizeHomePath(realpathSync(target))],
      '登记必须是 realpath 目标而非别名',
    )

    // 模拟升级前遗留：registry 里只有 junction 别名，没有真实目标。读取时必须补做 realpath。
    const legacyTarget = mkdtempSync(join(f.temp, OWN_PREFIXES[0] + 'legacy-target-'))
    const legacyAlias = join(f.temp, OWN_PREFIXES[0] + 'legacy-alias')
    writeFileSync(join(legacyTarget, 'marker.txt'), 'legacy-target')
    symlinkSync(legacyTarget, legacyAlias, process.platform === 'win32' ? 'junction' : 'dir')
    writeFileSync(registry, JSON.stringify([...registered, normalizeHomePath(legacyAlias)]))

    // 完整 home 尚不存在，且尾部有多级：只能 realpath 最近存在祖先，再拼接缺失尾部。
    const realContainer = mkdtempSync(join(f.temp, OWN_PREFIXES[0] + 'real-container-'))
    const aliasContainer = join(f.temp, OWN_PREFIXES[0] + 'alias-container')
    symlinkSync(realContainer, aliasContainer, process.platform === 'win32' ? 'junction' : 'dir')
    const missingTail = join('missing-one', 'missing-two', 'new-home')
    const aliasHome = join(aliasContainer, missingTail)
    const registerMissingScript =
      `import { registerUserHome } from ${JSON.stringify(INDEX_URL)}\n` +
      `await registerUserHome(${JSON.stringify(aliasHome)})\n`
    await runNodeScript(registerMissingScript, f.env)
    const realHome = join(realContainer, missingTail)
    const afterMissing = JSON.parse(readFileSync(registry, 'utf8'))
    assert.ok(
      afterMissing.includes(normalizeHomePath(realHome)),
      '不得保留祖先 junction 的词法别名',
    )
    mkdirSync(realHome, { recursive: true })
    writeFileSync(join(realHome, 'marker.txt'), 'real-nested-home')

    const swept = await cleanSweep(f.env)
    for (const protectedTarget of [target, legacyTarget]) {
      assert.equal(existsSync(join(protectedTarget, 'marker.txt')), true, '真实目标必须存活')
      assert.equal(swept.skippedReasons[protectedTarget.split(/[\\/]/).pop()], 'user-home')
    }
    assert.equal(
      existsSync(join(realHome, 'marker.txt')),
      true,
      '外层真实容器不得连带删除嵌套 home',
    )
    assert.equal(swept.skippedReasons[realContainer.split(/[\\/]/).pop()], 'user-home')
  } finally {
    rmSync(f.base, { recursive: true, force: true })
  }
})

test('clean --dry-run 展示 wouldRemove 计划，不冒充已删或已释放', { timeout: 30000 }, async () => {
  const f = createIsolatedTemp('iso-clean-dry-run-')
  try {
    const made = await runNodeScript(
      `import { createTempHome } from ${JSON.stringify(INDEX_URL)}\n` +
        `console.log(await createTempHome('dryrun'))\n`,
      f.env,
    )
    const candidate = made.stdout.trim().split('\n').pop()
    writeFileSync(join(candidate, 'marker.txt'), 'keep')
    const result = spawnSync(process.execPath, [CLEAN_BIN, 'clean', '--dry-run'], {
      env: f.env,
      encoding: 'utf8',
    })
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /计划清理: 1 个（dry-run，未删除）/)
    assert.match(result.stdout, /实际释放 0\.0MB/)
    assert.doesNotMatch(result.stdout, /已清理: 1 个/)
    assert.equal(existsSync(join(candidate, 'marker.txt')), true)
  } finally {
    rmSync(f.base, { recursive: true, force: true })
  }
})

test('registry 写入失败向调用方抛错，不被空 catch 吞掉', { timeout: 30000 }, async () => {
  const f = createIsolatedTemp('iso-registry-write-failure-')
  try {
    const home = mkdtempSync(join(f.temp, OWN_PREFIXES[0] + 'write-failure-'))
    // 让槽目录路径成为普通文件，mkdir/register 必然失败；所有故障样本都在隔离 TEMP 下。
    writeFileSync(join(f.temp, 'dsh-e2e-slots'), 'not-a-directory')
    const script =
      `import { registerUserHome } from ${JSON.stringify(INDEX_URL)}\n` +
      `try { await registerUserHome(${JSON.stringify(home)}) } ` +
      `catch (e) { console.log('caught:' + e.message) }\n`
    const { stdout } = await runNodeScript(script, f.env)
    assert.match(stdout, /caught:/, '持久化失败必须 reject')
    assert.equal(existsSync(home), true)
  } finally {
    rmSync(f.base, { recursive: true, force: true })
  }
})
