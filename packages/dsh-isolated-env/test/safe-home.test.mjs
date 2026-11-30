import test from 'node:test'
import assert from 'node:assert/strict'
import os, { tmpdir } from 'node:os'
import { join, parse, dirname, basename, resolve } from 'node:path'
import { readFile } from 'node:fs/promises'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { createIsolatedTemp, runNodeScript } from '../../../gate/test-fixtures.mjs'
import {
  assertSafeHome,
  assertDeletableHome,
  safeRemoveHome,
  createTempHome,
  registerUserHome,
  startInstance,
} from '../src/index.mjs'

const INDEX_URL = new URL('../src/index.mjs', import.meta.url).href

test('assertSafeHome 拒绝高危目录（用户主目录、祖先目录、盘符根、cwd、tmpdir、APPDATA）', () => {
  const userHome = os.homedir()
  const root = parse(userHome).root
  const homeParent = dirname(userHome)
  const dangerous = [
    userHome,
    userHome + (process.platform === 'win32' ? '\\' : '/'),
    homeParent,
    root,
    process.cwd(),
    tmpdir(),
    process.env.USERPROFILE,
    process.env.APPDATA,
    process.env.LOCALAPPDATA,
  ].filter(Boolean)

  for (const p of dangerous) {
    assert.throws(() => assertSafeHome(p), /拒绝/, `应拒绝高危路径: ${p}`)
  }

  const safe = join(tmpdir(), 'dsh-e2e-safe-unit-probe')
  assert.equal(assertSafeHome(safe), safe)
})

test('sweep protectedHomes 仅本次保护 cwd==plugin / plugin为cwd祖先，不写 registry', async () => {
  await assert.rejects(() => registerUserHome(process.cwd()), /拒绝使用/)
  const f = createIsolatedTemp('protected-homes-')
  try {
    const made = await runNodeScript(
      `import { createTempHome } from ${JSON.stringify(INDEX_URL)}\n` +
        `console.log(await createTempHome('plugin'))\n`,
      f.env,
    )
    const plugin = made.stdout.trim().split('\n').pop()
    const name = basename(plugin)
    const keep = join(plugin, 'keep.txt')
    const registry = join(f.temp, 'dsh-e2e-slots', 'user-homes.json')
    writeFileSync(keep, 'keep')

    for (const mode of ['cwd-is-plugin', 'plugin-is-cwd-ancestor']) {
      const cwd = mode === 'cwd-is-plugin' ? plugin : join(plugin, 'nested-cwd')
      if (mode === 'plugin-is-cwd-ancestor') mkdirSync(cwd, { recursive: true })
      const script =
        `import { sweep } from ${JSON.stringify(INDEX_URL)}\n` +
        `const r = await sweep({ protectedHomes: [process.env.TEST_PLUGIN_HOME] })\n` +
        `console.log(JSON.stringify(r))\n`
      const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
        cwd,
        env: { ...f.env, TEST_PLUGIN_HOME: plugin },
        encoding: 'utf8',
      })
      assert.equal(result.status, 0, result.stderr)
      const swept = JSON.parse(result.stdout.trim().split('\n').pop())
      assert.equal(swept.skippedReasons[name], 'user-home', mode)
      assert.equal(await readFile(keep, 'utf8'), 'keep')
      assert.equal(existsSync(keep), true, mode)
      assert.equal(existsSync(registry), false, 'protectedHomes 不得写永久登记')
    }

    // 保护只存在于上一次调用；默认 sweep 可删带有效 marker 的 plugin。
    const unprotected = await runNodeScript(
      `import { sweep } from ${JSON.stringify(INDEX_URL)}\n` +
        `console.log(JSON.stringify(await sweep()))\n`,
      f.env,
    )
    const result = JSON.parse(unprotected.stdout.trim().split('\n').pop())
    assert.ok(result.removed.includes(name))
    assert.equal(existsSync(plugin), false)
    assert.equal(existsSync(registry), false)

    // 默认 registry 读取仍执行高危断言；protectedHomes 的 protectOnly 不影响它。
    mkdirSync(dirname(registry), { recursive: true })
    writeFileSync(registry, JSON.stringify([process.cwd()]))
    const defaultRead = await runNodeScript(
      `import { sweep } from ${JSON.stringify(INDEX_URL)}\n` +
        `try { await sweep() } catch (e) { console.log(e.message) }\n`,
      f.env,
    )
    assert.match(defaultRead.stdout, /读取用户 home 登记失败/)
  } finally {
    rmSync(f.base, { recursive: true, force: true })
  }
})

test('registerUserHome 与 startInstance 拒绝 os.homedir() 且绝不写入 user-homes.json', async () => {
  const userHome = os.homedir()
  const norm = process.platform === 'win32' ? userHome.toLowerCase() : userHome
  await assert.rejects(() => registerUserHome(userHome), /拒绝使用/)
  await assert.rejects(() => startInstance({ plugin: process.cwd(), home: userHome }), /拒绝使用/)

  const file = join(tmpdir(), 'dsh-e2e-slots', 'user-homes.json')
  const raw = await readFile(file, 'utf8').catch(() => '[]')
  const arr = JSON.parse(raw)
  assert.ok(!arr.includes(norm), '高危用户主目录绝不能写入 user-homes.json')
})

test('assertDeletableHome 拒绝：用户目录/盘符根/临时根/非临时父目录/无前缀名', () => {
  const userHome = os.homedir()
  const bad = [
    userHome,
    parse(userHome).root,
    tmpdir(), // 父目录不是 tmpdir 且本身无前缀
    process.cwd(),
    join(tmpdir(), 'not-our-prefix'), // 父目录对但前缀不符
    join(process.cwd(), 'dsh-isolated-env-x'), // 前缀对但父目录不是 tmpdir
  ].filter(Boolean)
  for (const p of bad) {
    assert.throws(() => assertDeletableHome(p), /拒绝删除/, `应拒绝删除: ${p}`)
  }
  const ok = join(tmpdir(), 'dsh-isolated-env-unit-probe')
  assert.equal(assertDeletableHome(ok), ok)
})

test('safeRemoveHome 遇到不存在的目录只返回 skipped（不抛错、不删除）', async () => {
  const p = join(tmpdir(), 'dsh-isolated-env-nonexistent-probe')
  const r = await safeRemoveHome(p, { reason: 'unit-test' })
  assert.equal(r.removed, false)
  assert.equal(r.skipped, true)
})

test('createTempHome 拒绝非法 kind；生成目录形如 dsh-isolated-env-tmptest-<kind>- 且在 tmpdir、可安全删除', async () => {
  await assert.rejects(() => createTempHome('bad kind!'), /拒绝创建/)
  const dir = await createTempHome('unit')
  assert.ok(
    basename(dir).startsWith('dsh-isolated-env-tmptest-unit-'),
    '命名格式：包名前缀-tmptest-kind-',
  )
  assert.equal(resolve(dirname(dir)), resolve(tmpdir()), '必须建在系统临时目录下')
  const r = await safeRemoveHome(dir, { reason: 'unit-test' })
  assert.equal(r.removed, true)
})
