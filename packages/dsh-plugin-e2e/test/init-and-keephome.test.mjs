import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, existsSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

const E2E_BIN = new URL('../bin/dsh-plugin-e2e.mjs', import.meta.url).pathname.replace(
  /^\/([A-Za-z]:)/,
  '$1',
)

test('init --dir 真的写到目标目录（不是 cwd）', { timeout: 30000 }, () => {
  const base = mkdtempSync(join(tmpdir(), 'e2e-init-'))
  try {
    const target = join(base, 'intended-target')
    const r = spawnSync(process.execPath, [E2E_BIN, 'init', '--dir', target], {
      cwd: base,
      encoding: 'utf8',
    })
    assert.equal(r.status, 0, r.stderr)
    assert.equal(
      existsSync(join(target, 'e2e.config.mjs')),
      true,
      '--dir 指定的目录应有 e2e.config.mjs',
    )
    assert.equal(existsSync(join(base, 'e2e.config.mjs')), false, '不应写到 cwd')
    const cfg = readFileSync(join(target, 'e2e.config.mjs'), 'utf8')
    assert.match(cfg, /channel:\s*'chromium'/, 'init 生成的配置默认 channel 应为 chromium')
    const spec = readFileSync(join(target, 'e2e', 'e2e.spec.mjs'), 'utf8')
    assert.doesNotMatch(spec, /expect\(\s*true/, 'init 生成的 spec 不应再有 expect(true) 假断言')
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('keepHome 保留的自建 home 会被登记为用户资产（sweep 不删）', { timeout: 40000 }, () => {
  const base = mkdtempSync(join(tmpdir(), 'iso-keep-'))
  try {
    // 两个进程共用隔离 TEMP，registry 不触碰真实用户登记文件。
    const temp = join(base, 'temp')
    mkdirSync(temp)
    const env = { ...process.env, TEMP: temp, TMP: temp, TMPDIR: temp }
    delete env.DSH_E2E_HOME
    delete env.DSH_HOME
    const fakeHome = join(temp, 'dsh-isolated-env-KEEPHOME-PROBE')
    mkdirSync(fakeHome)
    writeFileSync(join(fakeHome, 'marker.txt'), 'keep')
    const indexUrl = new URL('../../dsh-isolated-env/src/index.mjs', import.meta.url).href
    const registerScript =
      `import { registerUserHome } from ${JSON.stringify(indexUrl)}\n` +
      `await registerUserHome(${JSON.stringify(fakeHome)})\n`
    const registered = spawnSync(process.execPath, ['--input-type=module', '-e', registerScript], {
      encoding: 'utf8',
      env,
    })
    assert.equal(registered.status, 0, registered.stderr)

    const sweepScript =
      `import { sweep } from ${JSON.stringify(indexUrl)}\n` +
      `const r = await sweep()\nconsole.log(JSON.stringify(r.removed))\n`
    const swept = spawnSync(process.execPath, ['--input-type=module', '-e', sweepScript], {
      encoding: 'utf8',
      env,
    })
    assert.equal(swept.status, 0, swept.stderr)
    assert.equal(existsSync(join(fakeHome, 'marker.txt')), true, '登记的 home 不得被另一进程删')
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})
