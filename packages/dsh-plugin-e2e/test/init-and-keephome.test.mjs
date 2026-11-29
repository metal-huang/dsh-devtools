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

test('keepHome 保留的自建 home 会被登记为用户资产（sweep 不删）', { timeout: 40000 }, async () => {
  const base = mkdtempSync(join(tmpdir(), 'iso-keep-'))
  try {
    // 直接调用 registerUserHome 验证登记语义（startInstance 的完整路径需要真 dsh）
    const { registerUserHome } = await import('../../dsh-isolated-env/src/index.mjs')
    const fakeHome = join(tmpdir(), 'dsh-isolated-env-KEEPHOME-PROBE')
    mkdirSync(fakeHome, { recursive: true })
    writeFileSync(join(fakeHome, 'marker.txt'), 'keep')
    await registerUserHome(fakeHome)
    // 另一个进程（干净环境）sweep 也不该删
    const script =
      `import { sweep } from ${JSON.stringify(new URL('../../dsh-isolated-env/src/index.mjs', import.meta.url).href)}\n` +
      `const r = await sweep()\nconsole.log(JSON.stringify(r.removed))\n`
    const env2 = { ...process.env }
    delete env2.DSH_E2E_HOME
    delete env2.DSH_HOME
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      encoding: 'utf8',
      env: env2,
    })
    assert.equal(r.status, 0, r.stderr)
    assert.equal(existsSync(join(fakeHome, 'marker.txt')), true, '登记的 home 不得被另一进程删')
    rmSync(fakeHome, { recursive: true, force: true })
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})
