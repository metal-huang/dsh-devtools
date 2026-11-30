import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  createIsolatedTemp,
  normalizeHomePath,
  writeFakeDshShim,
} from '../../../gate/test-fixtures.mjs'

const E2E_BIN = fileURLToPath(new URL('../bin/dsh-plugin-e2e.mjs', import.meta.url))
const ISOLATED_ENV_URL = new URL('../../dsh-isolated-env/src/index.mjs', import.meta.url).href

function makeFixture(prefix) {
  const { base, temp, env } = createIsolatedTemp(prefix)
  const plugin = join(base, 'plugin')
  mkdirSync(plugin)
  writeFileSync(join(plugin, 'package.json'), JSON.stringify({ name: '@local/cli-safety' }))
  const specPath = join(base, 'spec.mjs')
  writeFileSync(specPath, 'export default async function () {}\n')
  return { base, temp, env, plugin, specPath }
}

function writeConfig(f, config) {
  const path = join(f.base, 'e2e.config.mjs')
  writeFileSync(path, `export default ${JSON.stringify(config, null, 2)}\n`)
  return path
}

function runCli(f, config, extraEnv = {}) {
  const configPath = writeConfig(f, config)
  return spawnSync(process.execPath, [E2E_BIN, 'run', '--config', configPath], {
    cwd: f.base,
    env: { ...f.env, ...extraEnv },
    encoding: 'utf8',
    timeout: 30000,
  })
}

function registryEntries(f) {
  return JSON.parse(readFileSync(join(f.temp, 'dsh-e2e-slots', 'user-homes.json'), 'utf8'))
}

function pidAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    if (error.code === 'ESRCH') return false
    throw error
  }
}

async function waitForFile(path, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs
  while (!existsSync(path)) {
    if (Date.now() >= deadline) throw new Error('等待 fake dsh 真正退出超时: ' + path)
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

async function waitForPidExit(pidFile, timeoutMs = 5000) {
  assert.equal(existsSync(pidFile), true, 'fake dsh 应写入 pid 文件')
  const pid = Number(readFileSync(pidFile, 'utf8'))
  assert.ok(Number.isSafeInteger(pid) && pid > 0, `fake dsh pid 无效: ${pid}`)
  const deadline = Date.now() + timeoutMs
  while (pidAlive(pid)) {
    if (Date.now() >= deadline) {
      assert.fail(`fake dsh 进程 ${pid} 在 ${timeoutMs}ms 内未退出，拒绝清理 fixture`)
    }
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

function createOwnedTempDir(f) {
  const script =
    `import { createTempHome } from ${JSON.stringify(ISOLATED_ENV_URL)}\n` +
    `console.log(await createTempHome('web'))\n`
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    env: f.env,
    encoding: 'utf8',
  })
  assert.equal(result.status, 0, result.stderr)
  return result.stdout.trim().split('\n').pop()
}

function sweepInCleanProcess(f, protectedHomes = []) {
  const options = protectedHomes.length
    ? `{ protectedHomes: ${JSON.stringify(protectedHomes)} }`
    : ''
  const script =
    `import { sweep } from ${JSON.stringify(ISOLATED_ENV_URL)}\n` +
    `console.log(JSON.stringify(await sweep(${options})))\n`
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    env: f.env,
    encoding: 'utf8',
  })
  assert.equal(result.status, 0, result.stderr)
  return JSON.parse(result.stdout.trim().split('\n').pop())
}

test('desktop 显式 home 在 Electron 启动前完成安全校验与登记', { timeout: 40000 }, () => {
  const f = makeFixture('e2e-desktop-home-')
  try {
    const home = mkdtempSync(join(f.temp, 'dsh-isolated-env-desktop-'))
    writeFileSync(join(home, 'marker.txt'), 'desktop')
    const result = runCli(f, {
      lane: 'desktop',
      home,
      desktopExe: join(f.base, 'missing-electron.exe'),
      plugin: f.plugin,
      spec: f.specPath,
      out: join(f.base, 'out'),
    })
    // 这个夹具只验证 launch 之前已经持久化；Playwright 对缺失 Electron 的后续报错不属于本测试范围。
    assert.equal(result.status, 1, result.stderr)
    assert.equal(existsSync(join(home, 'marker.txt')), true, 'desktop 显式 home 应受登记保护')
    assert.ok(registryEntries(f).includes(normalizeHomePath(realpathSync(home))))
  } finally {
    rmSync(f.base, { recursive: true, force: true })
  }
})

function assertPluginProtectedOnlyForSweep(mode) {
  const f = makeFixture(`e2e-plugin-${mode}-`)
  try {
    const plugin = createOwnedTempDir(f)
    writeFileSync(join(plugin, 'package.json'), JSON.stringify({ name: '@local/current-plugin' }))
    const runCwd = mode === 'cwd' ? plugin : join(plugin, 'nested-cwd')
    if (mode === 'ancestor') mkdirSync(runCwd)
    const outDir = join(runCwd, 'lane-out')
    const configPath = join(runCwd, 'e2e.config.mjs')
    writeFileSync(
      configPath,
      `export default ${JSON.stringify({
        lane: 'desktop',
        plugin: mode === 'cwd' ? '.' : '..',
        desktopExe: join(f.base, 'missing-electron.exe'),
        spec: f.specPath,
        out: outDir,
      })}\n`,
    )
    const result = spawnSync(process.execPath, [E2E_BIN, 'run', '--config', configPath], {
      cwd: runCwd,
      env: f.env,
      encoding: 'utf8',
      timeout: 30000,
    })
    const output = result.stdout + result.stderr
    assert.equal(result.status, 1, output)
    assert.match(output, /desktop 通道需要 config\.home\/DSH_E2E_HOME/, '应进入 desktop 参数校验')
    assert.doesNotMatch(output, /高危路径|process\.cwd/)
    assert.equal(JSON.parse(readFileSync(join(outDir, 'summary.json'), 'utf8')).lane, 'desktop')

    const registryPath = join(f.temp, 'dsh-e2e-slots', 'user-homes.json')
    const entries = existsSync(registryPath) ? registryEntries(f) : []
    assert.equal(
      entries.includes(normalizeHomePath(realpathSync(plugin))),
      false,
      '本次 sweep 保护不得永久登记 plugin',
    )
    assert.equal(existsSync(join(plugin, '.dsh-isolated-env-owner.json')), true)
    assert.equal(existsSync(join(plugin, 'package.json')), true)

    const report = sweepInCleanProcess(f, [plugin])
    const name = plugin.split(/[\\/]/).pop()
    assert.equal(report.skippedReasons[name], 'user-home')
    assert.equal(report.removed.includes(name), false)
    assert.equal(existsSync(join(plugin, '.dsh-isolated-env-owner.json')), true)
    assert.equal(existsSync(join(plugin, 'package.json')), true)
  } finally {
    rmSync(f.base, { recursive: true, force: true })
  }
}

test('cwd===plugin 可进入 lane，plugin 仅受本次 sweep 保护且不写 registry', () => {
  assertPluginProtectedOnlyForSweep('cwd')
})

test('plugin 为 cwd 祖先也可进入 lane，仅受本次 sweep 保护且不写 registry', () => {
  assertPluginProtectedOnlyForSweep('ancestor')
})

test(
  'keepOnFailure 保留分支登记 instance.dshHome，后续干净进程 sweep 保留现场',
  { timeout: 40000 },
  async () => {
    const f = makeFixture('e2e-keep-on-failure-')
    const stopFile = join(f.base, 'stop-fake-dsh')
    const pidFile = join(f.base, 'fake-dsh.pid')
    const exitedFile = join(f.base, 'fake-dsh-exited')
    const observedHome = join(f.base, 'observed-home.txt')
    try {
      const leftover = createOwnedTempDir(f)
      writeFileSync(join(leftover, 'marker.txt'), 'dry-run')
      const fakeJs = join(f.base, 'fake-dsh.mjs')
      writeFileSync(
        fakeJs,
        `import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const home = process.env.DSH_HOME
if (process.argv.includes('--dump-config')) {
  writeFileSync(${JSON.stringify(observedHome)}, home)
  writeFileSync(join(home, 'marker.txt'), 'kept-on-failure')
  const profile = join(home, 'profiles', 'e2e')
  mkdirSync(profile, { recursive: true })
  writeFileSync(join(profile, 'package.json'), '{"name":"e2e","dsh":{"profile":{"bundles":[]}}}')
  process.exit(0)
}
process.on('exit', () => writeFileSync(${JSON.stringify(exitedFile)}, 'exited'))
writeFileSync(${JSON.stringify(pidFile)}, String(process.pid))
console.log('dsh web: http://127.0.0.1:9/?token=test')
while (!existsSync(${JSON.stringify(stopFile)})) await new Promise((r) => setTimeout(r, 50))
`,
      )
      const dshCli = writeFakeDshShim(f.base)
      const result = runCli(
        f,
        {
          lane: 'browser',
          channel: 'definitely-no-such-browser',
          keepOnFailure: true,
          mock: false,
          dshCli,
          plugin: f.plugin,
          spec: f.specPath,
          out: join(f.base, 'out'),
        },
        { DSH_E2E_DRY_RUN: '1' },
      )
      assert.equal(result.status, 1, result.stderr)
      assert.match(result.stdout, /\[keep-on-failure\] 实例保留/)
      assert.match(result.stdout, /\[sweep\]\[dry-run\] 计划清理: 1 个/, result.stdout)
      assert.doesNotMatch(result.stdout, /\[sweep\] 清理残留临时 home: 1 个/)
      assert.equal(existsSync(join(leftover, 'marker.txt')), true, 'dry-run autoSweep 不得真删')
      const home = readFileSync(observedHome, 'utf8')
      assert.ok(
        registryEntries(f).includes(normalizeHomePath(realpathSync(home))),
        '保留分支必须登记真实 home',
      )

      writeFileSync(stopFile, 'stop')
      await waitForFile(exitedFile)
      await waitForPidExit(pidFile)
      const report = sweepInCleanProcess(f)
      assert.equal(existsSync(join(home, 'marker.txt')), true, '另一进程 sweep 不得删除保留现场')
      assert.equal(report.skippedReasons[home.split(/[\\/]/).pop()], 'user-home')
    } finally {
      if (!existsSync(stopFile)) writeFileSync(stopFile, 'stop')
      if (existsSync(observedHome)) {
        await waitForFile(exitedFile)
        await waitForPidExit(pidFile)
      }
      rmSync(f.base, { recursive: true, force: true })
    }
  },
)
