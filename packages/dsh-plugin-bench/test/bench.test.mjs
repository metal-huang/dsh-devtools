import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { computePairedDelta, runBench, stats } from '../src/index.mjs'

const BIN_PATH = fileURLToPath(new URL('../bin/dsh-plugin-bench.mjs', import.meta.url))

test('runBench: 需要 config', () => {
  assert.throws(() => runBench({}), /需要 config/)
})

test('runBench: runs 必须正整数', () => {
  assert.throws(() => runBench({ config: 'x', runs: 0 }), /正整数/)
  assert.throws(() => runBench({ config: 'x', runs: 1.5 }), /正整数/)
})

test('runBench: config 不存在报错', () => {
  assert.throws(() => runBench({ config: './definitely-not-here.config.mjs' }), /config 不存在/)
})

test('stats: 补齐 trimmedMeanMs / stddevMs / iqrMs 并向后兼容既有字段', () => {
  // n < 5 时 trimmedMeanMs 等于 meanMs
  const small = stats([100, 110, 120, 500])
  assert.equal(small.runs, 4)
  assert.equal(small.meanMs, 207.5)
  assert.equal(small.trimmedMeanMs, 207.5)
  assert.equal(small.minMs, 100)
  assert.equal(small.maxMs, 500)
  assert.ok(small.stddevMs > 190)
  assert.ok(small.iqrMs > 0)

  // n >= 5 时去头尾 10%（至少各去 1 个）抗单点毛刺
  const spiky = stats([100, 102, 101, 103, 104, 102, 101, 103, 100, 5000])
  assert.equal(spiky.runs, 10)
  assert.equal(spiky.meanMs, 591.6)
  assert.equal(spiky.trimmedMeanMs, 102)
  assert.equal(spiky.p50Ms, 102)
  assert.equal(spiky.iqrMs, 2)
  assert.ok(spiky.stddevMs > 1500)

  const empty = stats([])
  assert.deepEqual(empty, {
    runs: 0,
    minMs: null,
    meanMs: null,
    trimmedMeanMs: null,
    p50Ms: null,
    p95Ms: null,
    maxMs: null,
    stddevMs: null,
    iqrMs: null,
  })
})

test('runBench interleaved: 偶数轮 baseline->candidate、奇数轮反转，并输出 pairedDelta 与 hostTelemetry', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bench-interleaved-'))
  const mainCfg = join(dir, 'main.config.mjs')
  const baseCfg = join(dir, 'base.config.mjs')
  writeFileSync(mainCfg, 'export default {}\n')
  writeFileSync(baseCfg, 'export default {}\n')
  try {
    const order = []
    const baseSeries = [100, 104, 98, 102, 101, 103]
    const mainSeries = [140, 144, 138, 142, 141, 143]
    const result = runBench({
      config: mainCfg,
      baseline: baseCfg,
      runs: 6,
      interleaved: true,
      _runOnce: (cfg, meta) => {
        order.push(`${meta.round}:${meta.role}`)
        const ms = meta.role === 'baseline' ? baseSeries[meta.round] : mainSeries[meta.round]
        return { ms, exitCode: 0, failed: false, lane: 'http' }
      },
    })

    assert.equal(result.interleaved, true)
    assert.deepEqual(order, [
      '0:baseline',
      '0:candidate',
      '1:candidate',
      '1:baseline',
      '2:baseline',
      '2:candidate',
      '3:candidate',
      '3:baseline',
      '4:baseline',
      '4:candidate',
      '5:candidate',
      '5:baseline',
    ])
    assert.equal(result.pairedDelta.pairs, 6)
    assert.equal(result.pairedDelta.meanMs, 40)
    assert.equal(result.pairedDelta.trimmedMeanMs, 40)
    assert.equal(result.pairedDelta.p50Ms, 40)
    assert.equal(result.pairedDelta.iqrMs, 0)
    assert.equal(result.pairedDelta.significant, true)
    assert.deepEqual(result.baseline.pairedDelta, result.pairedDelta)
    assert.equal(result.baseline.deltaMeanMs, 40)

    assert.equal(typeof result.hostTelemetry.platform, 'string')
    assert.equal(typeof result.hostTelemetry.arch, 'string')
    assert.equal(typeof result.hostTelemetry.cpuModel, 'string')
    assert.ok(result.hostTelemetry.cpuCores >= 1)
    assert.equal(result.hostTelemetry.loadavgBefore.length, 3)
    assert.equal(result.hostTelemetry.loadavgAfter.length, 3)

    // 显著性负面测试：噪声（baseIqr=25 => threshold=50）大于差值（deltaP50=12）时 significant=false
    const noisy = computePairedDelta([112, 137, 87, 162, 110, 130], [100, 125, 75, 150, 98, 118])
    assert.equal(noisy.p50Ms, 12)
    assert.equal(noisy.significant, false)

    // CLI --interleaved --dry-run 校验
    const cli = spawnSync(
      process.execPath,
      [
        BIN_PATH,
        'run',
        '--config',
        mainCfg,
        '--baseline',
        baseCfg,
        '--runs',
        '4',
        '--interleaved',
        '--dry-run',
      ],
      { encoding: 'utf8' },
    )
    assert.equal(cli.status, 0, cli.stderr)
    assert.match(cli.stdout, /interleaved=true/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
