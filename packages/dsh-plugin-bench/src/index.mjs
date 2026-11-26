// dsh-plugin-bench：跑 e2e 配置 N 次，量 wall-clock 延迟 & 通过率；可选 baseline 对比。
// 用途：插件对"一轮"的延迟影响（例如加了插件 vs 基线配置）。
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { join, dirname, resolve } from 'node:path'
import { existsSync } from 'node:fs'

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

function pct(sorted, p) {
  if (!sorted.length) return null
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return sorted[idx]
}

function stats(times) {
  const n = times.length
  const sorted = [...times].sort((a, b) => a - b)
  const sum = times.reduce((a, b) => a + b, 0)
  return {
    runs: n,
    minMs: n ? Math.min(...times) : null,
    meanMs: n ? +(sum / n).toFixed(1) : null,
    p50Ms: pct(sorted, 50),
    p95Ms: pct(sorted, 95),
    maxMs: n ? Math.max(...times) : null,
  }
}

/**
 * @param {{config:string, runs?:number, baseline?:string|null, timeoutMs?:number}} opts
 */
export function runBench({ config, runs = 1, baseline = null, timeoutMs = 300000 } = {}) {
  if (!config) throw new Error('runBench: 需要 config')
  if (!Number.isInteger(runs) || runs < 1)
    throw new Error('runBench: runs 必须是正整数，收到 ' + String(runs))
  const bin = e2eBin()
  const absConfig = resolve(config)
  if (!existsSync(absConfig)) throw new Error('config 不存在: ' + absConfig)
  const runOnce = (cfg) => {
    const t0 = Date.now()
    const r = spawnSync(process.execPath, [bin, 'run', '--config', cfg, '--json'], {
      encoding: 'utf8',
      timeout: timeoutMs,
    })
    const ms = Date.now() - t0
    const summary = parseSummary(r.stdout)
    // 保守：无有效 summary（或非布尔 failed）一律不算 pass，避免"没拿到结果=通过"
    const failed = summary && typeof summary.failed === 'boolean' ? summary.failed : true
    return { ms, exitCode: r.status, failed, summary }
  }
  const doRuns = (cfg) => {
    const times = []
    const results = []
    for (let i = 0; i < runs; i++) {
      const res = runOnce(cfg)
      times.push(res.ms)
      results.push({
        ms: res.ms,
        exitCode: res.exitCode,
        failed: res.failed,
        lane: res.summary && res.summary.lane,
      })
    }
    const pass = results.filter((r) => !r.failed && r.exitCode === 0).length
    return { config: cfg, runs, pass, fail: runs - pass, stats: stats(times), results }
  }
  let absB = null
  if (baseline) {
    absB = resolve(baseline)
    if (!existsSync(absB)) throw new Error('baseline config 不存在: ' + absB)
  }
  const main = doRuns(absConfig)
  let base = null
  if (absB) {
    const b = doRuns(absB)
    base = {
      ...b,
      deltaMeanMs:
        main.stats.meanMs != null && b.stats.meanMs != null
          ? +(main.stats.meanMs - b.stats.meanMs).toFixed(1)
          : null,
      deltaP95Ms:
        main.stats.p95Ms != null && b.stats.p95Ms != null
          ? +(main.stats.p95Ms - b.stats.p95Ms).toFixed(1)
          : null,
    }
  }
  return { config: absConfig, runs, main, baseline: base, e2eBin: bin }
}
