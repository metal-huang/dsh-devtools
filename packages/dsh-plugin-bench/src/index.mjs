// dsh-plugin-bench：跑 e2e 配置 N 次，量 wall-clock 延迟 & 通过率；可选 baseline 对比与交替配对抗噪统计。
// 用途：插件对"一轮"的延迟影响（例如加了插件 vs 基线配置）。
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import { dirname, join, resolve } from 'node:path'

function e2eBin() {
  // e2e 的 exports["."] 已带 default 条件，CJS 的 require.resolve 可以解析（此前只有 import 条件会
  // 报 ERR_PACKAGE_PATH_NOT_EXPORTED）。从解析到的主入口反推包根，再拼 bin。
  const req = createRequire(import.meta.url)
  let root
  try {
    root = dirname(dirname(req.resolve('dsh-plugin-e2e')))
  } catch (e) {
    throw new Error('无法解析 dsh-plugin-e2e（是否已安装？）：' + (e.code || e.message))
  }
  const bin = join(root, 'bin', 'dsh-plugin-e2e.mjs')
  if (!existsSync(bin)) throw new Error('找不到 dsh-plugin-e2e 的 bin：' + bin)
  return bin
}

function parseSummary(stdout) {
  const lines = String(stdout || '')
    .trim()
    .split('\n')
    .filter(Boolean)
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i].trim()
    if (l.startsWith('{') && l.endsWith('}')) {
      try {
        return JSON.parse(l)
      } catch {}
    }
  }
  return null
}

function round1(val) {
  return typeof val === 'number' && Number.isFinite(val) ? Number(val.toFixed(1)) : null
}

function pct(sorted, p) {
  if (!sorted.length) return null
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return sorted[idx]
}

function quantile(sorted, q) {
  if (!sorted.length) return null
  if (sorted.length === 1) return sorted[0]
  const pos = (sorted.length - 1) * q
  const lo = Math.floor(pos)
  const hi = Math.ceil(pos)
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo)
}

function sampleStddev(vals, mean) {
  if (!vals.length) return null
  if (vals.length === 1) return 0
  const sq = vals.reduce((acc, x) => acc + (x - mean) ** 2, 0)
  return round1(Math.sqrt(sq / (vals.length - 1)))
}

/** 计算延迟样本的基础与抗噪统计量（向后兼容既有字段，补齐 trimmedMeanMs / stddevMs / iqrMs）。 */
export function stats(times) {
  const vals = (times || []).filter((x) => typeof x === 'number' && Number.isFinite(x))
  const n = vals.length
  const sorted = [...vals].sort((a, b) => a - b)
  const sum = vals.reduce((a, b) => a + b, 0)
  const rawMean = n ? sum / n : null
  const meanMs = round1(rawMean)
  let trimmedMeanMs = meanMs
  if (n >= 5) {
    const k = Math.max(1, Math.floor(n * 0.1))
    const slice = sorted.slice(k, n - k)
    const tSum = slice.reduce((a, b) => a + b, 0)
    trimmedMeanMs = round1(tSum / slice.length)
  }
  const q1 = quantile(sorted, 0.25)
  const q3 = quantile(sorted, 0.75)
  return {
    runs: n,
    minMs: n ? sorted[0] : null,
    meanMs,
    trimmedMeanMs,
    p50Ms: pct(sorted, 50),
    p95Ms: pct(sorted, 95),
    maxMs: n ? sorted[n - 1] : null,
    stddevMs: n ? sampleStddev(vals, rawMean) : null,
    iqrMs: q1 != null && q3 != null ? round1(q3 - q1) : null,
  }
}

/** 计算配对差值统计（candidate - baseline）与抗噪显著性判定（仅纳入双方均有限的配对样本）。 */
export function computePairedDelta(mainTimes, baseTimes, { minNoiseFloorMs = 15 } = {}) {
  const mainArr = Array.isArray(mainTimes) ? mainTimes : []
  const baseArr = Array.isArray(baseTimes) ? baseTimes : []
  const slotCount = Math.min(mainArr.length, baseArr.length)
  const deltas = []
  const pairedBase = []
  for (let i = 0; i < slotCount; i += 1) {
    const m = mainArr[i]
    const b = baseArr[i]
    if (
      typeof m === 'number' &&
      Number.isFinite(m) &&
      typeof b === 'number' &&
      Number.isFinite(b)
    ) {
      deltas.push(round1(m - b))
      pairedBase.push(b)
    }
  }
  const dStats = stats(deltas)
  const bStats = stats(pairedBase)
  const baseIqr = bStats.iqrMs ?? 0
  const thresholdMs = round1(Math.max(2 * baseIqr, minNoiseFloorMs))
  const significant =
    deltas.length > 0 && dStats.p50Ms != null ? Math.abs(dStats.p50Ms) > thresholdMs : false
  return {
    pairs: deltas.length,
    droppedPairs: slotCount - deltas.length,
    deltasMs: deltas,
    meanMs: dStats.meanMs,
    trimmedMeanMs: dStats.trimmedMeanMs,
    p50Ms: dStats.p50Ms,
    iqrMs: dStats.iqrMs,
    stddevMs: dStats.stddevMs,
    thresholdMs,
    significant,
  }
}

function captureLoadavg() {
  return os.loadavg().map((v) => Number(v.toFixed(2)))
}

function buildRunRecord(cfg, results) {
  const times = results.map((r) => r.ms)
  const pass = results.filter((r) => !r.failed && r.exitCode === 0).length
  return {
    config: cfg,
    runs: results.length,
    pass,
    fail: results.length - pass,
    stats: stats(times),
    results,
  }
}

function createDefaultRunner(bin, timeoutMs) {
  return (cfg) => {
    const t0 = Date.now()
    const r = spawnSync(process.execPath, [bin, 'run', '--config', cfg, '--json'], {
      encoding: 'utf8',
      timeout: timeoutMs,
    })
    const ms = Date.now() - t0
    const summary = parseSummary(r.stdout)
    // 保守：无有效 summary（或非布尔 failed）一律不算 pass，避免"没拿到结果=通过"
    const failed = summary && typeof summary.failed === 'boolean' ? summary.failed : true
    return { ms, exitCode: r.status, failed, lane: summary && summary.lane }
  }
}

function runInterleavedPair(absConfig, absB, runs, runOnce) {
  const mainResults = []
  const baseResults = []
  for (let i = 0; i < runs; i += 1) {
    // 偶数轮 baseline -> candidate，奇数轮 candidate -> baseline，抵消时间漂移与顺序偏移。
    if (i % 2 === 0) {
      baseResults.push(runOnce(absB, { role: 'baseline', round: i }))
      mainResults.push(runOnce(absConfig, { role: 'candidate', round: i }))
    } else {
      mainResults.push(runOnce(absConfig, { role: 'candidate', round: i }))
      baseResults.push(runOnce(absB, { role: 'baseline', round: i }))
    }
  }
  return {
    main: buildRunRecord(absConfig, mainResults),
    base: buildRunRecord(absB, baseResults),
  }
}

function runSequential(cfg, runs, role, runOnce) {
  const results = []
  for (let i = 0; i < runs; i += 1) {
    results.push(runOnce(cfg, { role, round: i }))
  }
  return buildRunRecord(cfg, results)
}

function resolveBenchConfigs(config, baseline, runs) {
  if (!config) throw new Error('runBench: 需要 config')
  if (!Number.isInteger(runs) || runs < 1) {
    throw new Error('runBench: runs 必须是正整数，收到 ' + String(runs))
  }
  const absConfig = resolve(config)
  if (!existsSync(absConfig)) throw new Error('config 不存在: ' + absConfig)
  let absB = null
  if (baseline) {
    absB = resolve(baseline)
    if (!existsSync(absB)) throw new Error('baseline config 不存在: ' + absB)
  }
  return { absConfig, absB }
}

function isPassedRun(result) {
  return Boolean(result && !result.failed && result.exitCode === 0)
}

function buildBaselineSummary(main, baseRaw, useInterleaved) {
  if (!baseRaw) return { base: null, pairedDelta: null }
  const pairedDelta = useInterleaved
    ? computePairedDelta(
        main.results.map((r) => (isPassedRun(r) ? r.ms : null)),
        baseRaw.results.map((r) => (isPassedRun(r) ? r.ms : null)),
      )
    : null
  const mainPassStats = stats(main.results.filter(isPassedRun).map((r) => r.ms))
  const basePassStats = stats(baseRaw.results.filter(isPassedRun).map((r) => r.ms))
  const deltaMeanMs =
    mainPassStats.meanMs != null && basePassStats.meanMs != null
      ? round1(mainPassStats.meanMs - basePassStats.meanMs)
      : null
  const deltaP95Ms =
    mainPassStats.p95Ms != null && basePassStats.p95Ms != null
      ? round1(mainPassStats.p95Ms - basePassStats.p95Ms)
      : null
  const base = { ...baseRaw, deltaMeanMs, deltaP95Ms, ...(pairedDelta ? { pairedDelta } : {}) }
  return { base, pairedDelta }
}

/**
 * @param {{config:string, runs?:number, baseline?:string|null, interleaved?:boolean, timeoutMs?:number}} opts
 */
export function runBench({
  config,
  runs = 1,
  baseline = null,
  interleaved = false,
  timeoutMs = 300000,
  _runOnce = null,
} = {}) {
  const { absConfig, absB } = resolveBenchConfigs(config, baseline, runs)
  const bin = _runOnce ? '(injected)' : e2eBin()
  const runOnce = _runOnce || createDefaultRunner(bin, timeoutMs)
  const useInterleaved = Boolean(interleaved && absB)
  const loadavgBefore = captureLoadavg()

  let main
  let baseRaw = null
  if (useInterleaved) {
    const pair = runInterleavedPair(absConfig, absB, runs, runOnce)
    main = pair.main
    baseRaw = pair.base
  } else {
    main = runSequential(absConfig, runs, 'candidate', runOnce)
    if (absB) baseRaw = runSequential(absB, runs, 'baseline', runOnce)
  }

  const hostTelemetry = {
    platform: os.platform(),
    arch: os.arch(),
    cpuModel: os.cpus()[0]?.model || 'unknown',
    cpuCores: os.cpus().length,
    loadavgBefore,
    loadavgAfter: captureLoadavg(),
  }
  const { base, pairedDelta } = buildBaselineSummary(main, baseRaw, useInterleaved)

  return {
    config: absConfig,
    runs,
    interleaved: useInterleaved,
    main,
    baseline: base,
    ...(pairedDelta ? { pairedDelta } : {}),
    hostTelemetry,
    e2eBin: bin,
  }
}
