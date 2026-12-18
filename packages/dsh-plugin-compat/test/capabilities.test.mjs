import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeFakeDshShim } from '../../../gate/test-fixtures.mjs'
import { extractWarnings, finishProbeHome, probeProfile } from '../src/capabilities.mjs'
import { compatCheck } from '../src/check.mjs'

function fakeDsh(base) {
  const script = join(base, 'fake-dsh.mjs')
  writeFileSync(
    script,
    `import { writeFileSync } from 'node:fs'\n` +
      `import { join } from 'node:path'\n` +
      `writeFileSync(join(process.env.DSH_HOME, 'marker.txt'), 'probe')\n` +
      `console.log(process.argv.includes('--dump-config-schema') ? '{"schema":true}' : '{"config":true}')\n`,
  )
  return writeFakeDshShim(base)
}

test('probeProfile 服从 DSH_E2E_DRY_RUN=1：不删 home，并明确报告 dry-run 保留', () => {
  const base = mkdtempSync(join(tmpdir(), 'compat-dry-run-test-'))
  const previous = process.env.DSH_E2E_DRY_RUN
  const originalLog = console.log
  const logs = []
  let out
  try {
    process.env.DSH_E2E_DRY_RUN = '1'
    console.log = (...args) => logs.push(args.join(' '))
    out = probeProfile(fakeDsh(base), 'web')
  } finally {
    console.log = originalLog
    if (previous === undefined) delete process.env.DSH_E2E_DRY_RUN
    else process.env.DSH_E2E_DRY_RUN = previous
  }
  try {
    assert.equal(out.dryRun, true)
    assert.equal(out.cleanup, 'dry-run-kept')
    assert.equal(existsSync(join(out.home, 'marker.txt')), true, 'dry-run 不得删除探针 home')
    assert.ok(
      logs.some((line) => line.includes('[cleanup][dry-run]') && line.includes(out.home)),
      '结果日志必须明确说明 dry-run 保留及实际路径',
    )
  } finally {
    rmSync(out.home, { recursive: true, force: true })
    rmSync(base, { recursive: true, force: true })
  }
})

test('probe home 真删失败时保留真实路径并报告 cleanup:failed', () => {
  const base = mkdtempSync(join(tmpdir(), 'compat-remove-failure-test-'))
  const home = join(base, 'not-a-probe-prefix')
  mkdirSync(home)
  const originalError = console.error
  const errors = []
  try {
    console.error = (...args) => errors.push(args.join(' '))
    // 用守卫拒绝制造确定性的删除失败，不依赖 OS 权限或句柄时序。
    const result = finishProbeHome(home, { keepHome: false, dryRun: false })
    assert.equal(result.home, home)
    assert.equal(result.dryRun, false)
    assert.equal(result.cleanup, 'failed')
    assert.equal(existsSync(home), true)
    assert.ok(errors.some((line) => line.includes('[cleanup][FAILED]')))
  } finally {
    console.error = originalError
    rmSync(base, { recursive: true, force: true })
  }
})

test('extractWarnings：stdout 中合法 YAML 键 failOnStartupError: false 不误报，stderr error: 与 patch 缺失仍捕获', () => {
  const yamlStdout = [
    'plugins:',
    '  - id: my-plugin',
    '    config:',
    '      failOnStartupError: false',
    '      onError: ignore',
  ].join('\n')
  assert.deepEqual(extractWarnings({ stdout: yamlStdout, stderr: '' }), [])

  const mixed = extractWarnings({
    stdout: `${yamlStdout}\nWARN patch: entry missing-svc not found\n`,
    stderr: 'Error: failed to load module\npatch: entry legacy-svc not found\n',
  })
  assert.deepEqual(mixed, [
    'WARN patch: entry missing-svc not found',
    'Error: failed to load module',
    'patch: entry legacy-svc not found',
  ])
})

test('compatCheck：0.3.0-rc.4 已纳入 dshTestedOn 清单，返回 OK', () => {
  const base = mkdtempSync(join(tmpdir(), 'compat-rc4-test-'))
  try {
    writeFileSync(
      join(base, 'fake-dsh.mjs'),
      `if (process.argv.includes('--version')) { console.log('0.3.0-rc.4'); process.exit(0) }\n` +
        `console.log(process.argv.includes('--dump-config-schema') ? '{"schema":true}' : 'failOnStartupError: false')\n`,
    )
    const cli = writeFakeDshShim(base)
    const r = compatCheck({ dshCli: cli, profile: 'web' })
    assert.equal(r.version, '0.3.0-rc.4')
    assert.equal(r.verdict, 'OK')
    assert.equal(r.ok, true)
    assert.ok(r.testedOn.includes('0.3.0-rc.4'))
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})
