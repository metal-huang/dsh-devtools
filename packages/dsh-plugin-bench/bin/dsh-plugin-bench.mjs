#!/usr/bin/env node
// dsh-plugin-bench：跑 e2e 配置 N 次量延迟/通过率，可选 baseline 对比与交替配对统计。
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { runBench } from '../src/index.mjs'

const USAGE =
  '用法: dsh-plugin-bench run --config <e2e.config.mjs> [--runs N] [--baseline <base.config.mjs>] [--interleaved] [--json] [--dry-run]'
const BOOL_FLAGS = new Set(['json', 'dry-run', 'interleaved', 'help', 'h'])

function parse(argv) {
  const o = { _: [] }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--') {
      o._.push(...argv.slice(i + 1))
      break
    }
    if (a.startsWith('--')) {
      let k = a.slice(2)
      let v
      const eq = k.indexOf('=')
      if (eq >= 0) {
        v = k.slice(eq + 1)
        k = k.slice(0, eq)
      } else if (!BOOL_FLAGS.has(k) && argv[i + 1] !== undefined && !argv[i + 1].startsWith('-')) {
        v = argv[i + 1]
        i++
      }
      o[k] = v === undefined ? true : v
    } else {
      o._.push(a)
    }
  }
  return o
}

const o = parse(process.argv.slice(2))
if (o.help || o.h) {
  console.log(USAGE)
  process.exit(0)
}
const sub = o._[0] || 'run'
if (sub !== 'run' || o._.length > 1) {
  console.error('未知子命令/多余参数: ' + o._.join(' ') + '\n' + USAGE)
  process.exit(2)
}
const allowed = new Set([
  'config',
  'runs',
  'baseline',
  'interleaved',
  'json',
  'dry-run',
  'help',
  'h',
])
const bad = Object.keys(o).filter((k) => k !== '_' && !allowed.has(k))
if (bad.length) {
  console.error('未知参数: ' + bad.map((k) => '--' + k).join(', ') + '\n' + USAGE)
  process.exit(2)
}
for (const need of ['config', 'runs', 'baseline']) {
  if (o[need] === true) {
    console.error('参数 --' + need + ' 缺值\n' + USAGE)
    process.exit(2)
  }
}
const config = o.config || 'e2e.config.mjs'
const absConfig = resolve(config)
if (!existsSync(absConfig)) {
  console.error('config 不存在: ' + absConfig)
  process.exit(1)
}
const baseline = o.baseline || null
if (baseline && !existsSync(resolve(baseline))) {
  console.error('baseline config 不存在: ' + resolve(baseline))
  process.exit(1)
}
const runsRaw = o.runs === undefined ? 1 : Number(o.runs)
if (!Number.isInteger(runsRaw) || runsRaw < 1) {
  console.error('--runs 必须是正整数，收到 ' + String(o.runs))
  process.exit(2)
}
const interleaved = Boolean(o.interleaved)
if (o['dry-run']) {
  console.log(
    'dry-run ok: config=' +
      absConfig +
      ' runs=' +
      runsRaw +
      (baseline ? ' baseline=' + resolve(baseline) : '') +
      (interleaved ? ' interleaved=true' : ''),
  )
  process.exit(0)
}

let r
try {
  r = runBench({ config, runs: runsRaw, baseline, interleaved })
} catch (e) {
  console.error(e.message || String(e))
  process.exit(1)
}
if (o.json) {
  console.log(JSON.stringify(r, null, 2))
} else {
  const line = (title, s, pass, fail) =>
    `  ${title}: runs=${s.runs} pass=${pass} fail=${fail}  min=${s.minMs} mean=${s.meanMs} trimmed=${s.trimmedMeanMs} p50=${s.p50Ms} p95=${s.p95Ms} max=${s.maxMs} sd=${s.stddevMs} iqr=${s.iqrMs} ms`
  console.log('bench: ' + r.config + (r.interleaved ? ' (interleaved)' : ''))
  console.log(line('main', r.main.stats, r.main.pass, r.main.fail))
  if (r.baseline) {
    console.log(line('base', r.baseline.stats, r.baseline.pass, r.baseline.fail))
    console.log(
      '  delta: mean=' +
        r.baseline.deltaMeanMs +
        ' ms, p95=' +
        r.baseline.deltaP95Ms +
        ' ms（main - base）',
    )
    if (r.pairedDelta) {
      const pd = r.pairedDelta
      console.log(
        `  pairedDelta: mean=${pd.meanMs} trimmed=${pd.trimmedMeanMs} p50=${pd.p50Ms} iqr=${pd.iqrMs} ms (threshold=${pd.thresholdMs} ms, significant=${pd.significant})`,
      )
    }
  }
}
const anyFail = r.main.fail > 0 || (r.baseline && r.baseline.fail > 0)
process.exit(anyFail ? 1 : 0)
