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
    assert.equal(noisy.droppedPairs, 0)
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

test('computePairedDelta: 仅基于有效配对样本计算 IQR/阈值并过滤 null/NaN（P2 回归）', () => {
  // 未配对的尾部 baseline=1000 不得污染 baseIqr（有效配对 baseline 仅 [100] -> baseIqr=0, threshold=15）
  const uneven = computePairedDelta([120], [100, 1000])
  assert.equal(uneven.pairs, 1)
  assert.equal(uneven.droppedPairs, 0)
  assert.deepEqual(uneven.deltasMs, [20])
  assert.equal(uneven.p50Ms, 20)
  assert.equal(uneven.thresholdMs, 15)
  assert.equal(uneven.significant, true)

  // null/NaN 不得被隐式转成 0 参与差值计算
  const nullPair = computePairedDelta([null], [100])
  assert.equal(nullPair.pairs, 0)
  assert.equal(nullPair.droppedPairs, 1)
  assert.deepEqual(nullPair.deltasMs, [])
  assert.equal(nullPair.p50Ms, null)
  assert.equal(nullPair.meanMs, null)
  assert.equal(nullPair.trimmedMeanMs, null)
  assert.equal(nullPair.significant, false)

  const mixed = computePairedDelta([140, null, 142, Number.NaN], [100, 900, 102, 500])
  assert.equal(mixed.pairs, 2)
  assert.equal(mixed.droppedPairs, 2)
  assert.deepEqual(mixed.deltasMs, [40, 40])
  assert.equal(mixed.p50Ms, 40)
  assert.equal(mixed.thresholdMs, 15)
  assert.equal(mixed.significant, true)
})

test('runBench interleaved: 失败轮次不计入配对显著性，全失败时返回 null 与 significant=false（P2 回归）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bench-failed-pairs-'))
  const mainCfg = join(dir, 'main.config.mjs')
  const baseCfg = join(dir, 'base.config.mjs')
  writeFileSync(mainCfg, 'export default {}\n')
  writeFileSync(baseCfg, 'export default {}\n')
  try {
    // 全部 candidate 1ms 快速崩溃 vs baseline 200ms 成功：不得误报“提速 -199ms 且 significant=true”
    const allFail = runBench({
      config: mainCfg,
      baseline: baseCfg,
      runs: 3,
      interleaved: true,
      _runOnce: (_cfg, meta) =>
        meta.role === 'candidate'
          ? { ms: 1, exitCode: 1, failed: true, lane: 'http' }
          : { ms: 200, exitCode: 0, failed: false, lane: 'http' },
    })
    assert.equal(allFail.pairedDelta.pairs, 0)
    assert.equal(allFail.pairedDelta.droppedPairs, 3)
    assert.equal(allFail.pairedDelta.p50Ms, null)
    assert.equal(allFail.pairedDelta.meanMs, null)
    assert.equal(allFail.pairedDelta.trimmedMeanMs, null)
    assert.equal(allFail.pairedDelta.significant, false)
    assert.equal(allFail.baseline.deltaMeanMs, null)
    assert.equal(allFail.baseline.deltaP95Ms, null)

    // 部分轮次失败时仅保留双方同轮均成功的样本
    const partial = runBench({
      config: mainCfg,
      baseline: baseCfg,
      runs: 4,
      interleaved: true,
      _runOnce: (_cfg, meta) => {
        if (meta.round === 1 && meta.role === 'candidate') {
          return { ms: 1, exitCode: 1, failed: true, lane: 'http' }
        }
        if (meta.round === 2 && meta.role === 'baseline') {
          return { ms: 1, exitCode: 0, failed: true, lane: 'http' }
        }
        return {
          ms: meta.role === 'candidate' ? 140 : 100,
          exitCode: 0,
          failed: false,
          lane: 'http',
        }
      },
    })
    assert.equal(partial.pairedDelta.pairs, 2)
    assert.equal(partial.pairedDelta.droppedPairs, 2)
    assert.deepEqual(partial.pairedDelta.deltasMs, [40, 40])
    assert.equal(partial.pairedDelta.p50Ms, 40)
    assert.equal(partial.pairedDelta.significant, true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
