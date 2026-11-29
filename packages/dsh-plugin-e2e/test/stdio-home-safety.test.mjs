import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import {
  createIsolatedTemp,
  normalizeHomePath,
  spawnNodeScript,
  writeFakeDshShim,
} from '../../../gate/test-fixtures.mjs'

const STDIO_URL = new URL('../src/stdio.mjs', import.meta.url).href
const ISOLATED_ENV_URL = new URL('../../dsh-isolated-env/src/index.mjs', import.meta.url).href

function makeFixture(prefix) {
  const { base, temp, env } = createIsolatedTemp(prefix)
  const gate = join(base, 'continue-dump')
  const fakeJs = join(base, 'fake-dsh.mjs')
  writeFileSync(
    fakeJs,
    `import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const home = process.env.DSH_HOME
writeFileSync(process.env.TEST_OBSERVED_HOME, home)
writeFileSync(
  process.env.TEST_SLOT_OBSERVATION,
  String(existsSync(join(tmpdir(), 'dsh-e2e-slots', 'slot-0'))),
)
if (process.argv.includes('--dump-config')) {
  writeFileSync(join(home, 'marker.txt'), 'active-home')
  const deadline = Date.now() + 10000
  while (!existsSync(${JSON.stringify(gate)})) {
    if (Date.now() > deadline) throw new Error('等待测试 gate 超时')
    await sleep(50)
  }
  const profile = join(home, 'profiles', 'e2e-sdk')
  mkdirSync(profile, { recursive: true })
  writeFileSync(join(profile, 'package.json'), '{"name":"e2e","dsh":{"profile":{"bundles":[]}}}')
  process.exit(0)
}
let input = ''
process.stdin.on('data', (chunk) => {
  input += String(chunk)
  for (;;) {
    const at = input.indexOf('\\n')
    if (at < 0) break
    const line = input.slice(0, at)
    input = input.slice(at + 1)
    if (!line.trim()) continue
    const request = JSON.parse(line)
    if (request.method === 'initialize') {
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: request.id, error: { message: 'intentional test stop' } }) + '\\n')
      setTimeout(() => process.exit(0), 20)
    }
  }
})
`,
  )
  const dshCli = writeFakeDshShim(base)
  const plugin = join(base, 'plugin')
  mkdirSync(plugin)
  writeFileSync(join(plugin, 'package.json'), JSON.stringify({ name: '@local/stdio-safety' }))
  const specPath = join(base, 'unused-spec.mjs')
  writeFileSync(
    specPath,
    'export default async function () { throw new Error("不应执行到 spec") }\n',
  )
  return {
    base,
    temp,
    gate,
    dshCli,
    plugin,
    specPath,
    env,
    observedHome: join(base, 'observed-home.txt'),
    slotObservation: join(base, 'slot-observation.txt'),
  }
}

function launchDriver(f, maxParallel, extraConfig = {}) {
  const script =
    `import { runStdioLane } from ${JSON.stringify(STDIO_URL)}\n` +
    `try {\n` +
    `  await runStdioLane({\n` +
    `    config: { dshCli: ${JSON.stringify(f.dshCli)}, maxParallel: Number(process.env.TEST_MAX_PARALLEL), ...${JSON.stringify(extraConfig)} },\n` +
    `    plugin: ${JSON.stringify(f.plugin)}, specPath: ${JSON.stringify(f.specPath)},\n` +
    `    outDir: ${JSON.stringify(join(f.base, 'out'))}, emit() {}, expect() {}, expectClose() {},\n` +
    `  })\n` +
    `  console.log(JSON.stringify({ unexpectedSuccess: true }))\n` +
    `} catch (e) { console.log(JSON.stringify({ error: String(e && e.message || e) })) }\n` +
    `process.exit(0)\n`
  return spawnNodeScript(script, {
    env: f.env,
    extraEnv: {
      TEST_MAX_PARALLEL: String(maxParallel),
      TEST_OBSERVED_HOME: f.observedHome,
      TEST_SLOT_OBSERVATION: f.slotObservation,
    },
    label: 'stdio driver',
  })
}

async function waitFor(fn, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = await fn()
    if (value) return value
    await new Promise((r) => setTimeout(r, 50))
  }
  throw new Error('等待测试条件超时')
}

function cleanSweep(env) {
  const script =
    `import { sweep } from ${JSON.stringify(ISOLATED_ENV_URL)}\n` +
    `console.log(JSON.stringify(await sweep()))\n`
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    env,
    encoding: 'utf8',
  })
  assert.equal(r.status, 0, r.stderr)
  return JSON.parse(r.stdout.trim().split('\n').pop())
}

function registeredHomes(f) {
  try {
    return JSON.parse(readFileSync(join(f.temp, 'dsh-e2e-slots', 'user-homes.json'), 'utf8'))
  } catch {
    return []
  }
}

async function assertActiveHomeSurvives(f, home) {
  await waitFor(() => existsSync(join(home, 'marker.txt')))
  const swept = cleanSweep(f.env)
  const name = home.split(/[\\/]/).pop()
  assert.equal(swept.skippedReasons[name], 'in-use')
  assert.ok(!swept.removed.includes(name))
  assert.equal(existsSync(join(home, 'marker.txt')), true, '干净进程不得删除活跃 home')
  assert.ok(!registeredHomes(f).includes(normalizeHomePath(home)), '普通自建 home 不应永久登记')
}

async function disposeDriver(f, driver) {
  if (!existsSync(f.gate)) writeFileSync(f.gate, 'continue')
  driver.child.kill()
  await driver.done.catch(() => {})
  rmSync(f.base, { recursive: true, force: true })
}

test(
  'stdio 自建 home 立即绑定活槽，另一干净进程 sweep 不删活跃 home',
  { timeout: 40000 },
  async () => {
    const f = makeFixture('e2e-stdio-active-home-')
    const driver = launchDriver(f, 1)
    try {
      const home = await waitFor(() => {
        try {
          const owner = JSON.parse(
            readFileSync(join(f.temp, 'dsh-e2e-slots', 'slot-0', 'owner.json'), 'utf8'),
          )
          return owner.home || null
        } catch {
          return null
        }
      })
      await assertActiveHomeSurvives(f, home)

      writeFileSync(f.gate, 'continue')
      const result = await driver.done
      assert.match(result.stdout, /initialize 失败/, result.stderr)
      assert.equal(existsSync(home), false, '车道结束后普通自建 home 仍应由安全入口清理')
      assert.ok(!registeredHomes(f).includes(normalizeHomePath(home)), '清理后也不得留下永久登记')
    } finally {
      await disposeDriver(f, driver)
    }
  },
)

test(
  'stdio maxParallel:0 不占普通槽，但干净进程 sweep 仍保护活跃 home',
  { timeout: 40000 },
  async () => {
    const f = makeFixture('e2e-stdio-unlimited-')
    const driver = launchDriver(f, 0)
    try {
      const home = await waitFor(() => {
        const slotsDir = join(f.temp, 'dsh-e2e-slots')
        try {
          for (const name of readdirSync(slotsDir)) {
            if (!name.startsWith('slot-unlimited-')) continue
            const owner = JSON.parse(readFileSync(join(slotsDir, name, 'owner.json'), 'utf8'))
            if (owner.home) return owner.home
          }
        } catch {
          return null
        }
        return null
      })
      assert.equal(
        existsSync(join(f.temp, 'dsh-e2e-slots', 'slot-0')),
        false,
        '不得创建普通 slot-0',
      )
      await assertActiveHomeSurvives(f, home)

      writeFileSync(f.gate, 'continue')
      const result = await driver.done
      assert.match(result.stdout, /initialize 失败/, result.stderr)
      assert.equal(readFileSync(f.slotObservation, 'utf8'), 'false', '0 不应回落成默认槽容量')
      assert.equal(existsSync(home), false, '车道结束后普通自建 home 仍应安全清理')
      assert.ok(!registeredHomes(f).includes(normalizeHomePath(home)))
    } finally {
      await disposeDriver(f, driver)
    }
  },
)

test('stdio userHome 与 keepHome 仍永久登记，干净进程 sweep 跳过', { timeout: 60000 }, async () => {
  for (const mode of ['userHome', 'keepHome']) {
    const f = makeFixture(`e2e-stdio-${mode}-`)
    writeFileSync(f.gate, 'continue')
    const explicitHome =
      mode === 'userHome' ? mkdtempSync(join(f.temp, 'dsh-isolated-env-explicit-')) : null
    const driver = launchDriver(f, 1, {
      ...(explicitHome ? { home: explicitHome } : {}),
      ...(mode === 'keepHome' ? { keepHome: true } : {}),
    })
    try {
      const result = await driver.done
      assert.match(result.stdout, /initialize 失败/, result.stderr)
      const home = readFileSync(f.observedHome, 'utf8')
      assert.equal(existsSync(join(home, 'marker.txt')), true, `${mode} 应保留 home`)
      assert.ok(registeredHomes(f).includes(normalizeHomePath(home)), `${mode} 应持久化登记`)
      const swept = cleanSweep(f.env)
      assert.equal(swept.skippedReasons[home.split(/[\\/]/).pop()], 'user-home')
      assert.equal(existsSync(join(home, 'marker.txt')), true)
    } finally {
      await disposeDriver(f, driver)
    }
  }
})
