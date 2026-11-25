#!/usr/bin/env node
// dsh-plugin-bench：跑 e2e 配置 N 次量延迟/通过率，可选 baseline 对比。
import { runBench } from '../src/index.mjs'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

const args = process.argv.slice(2)
if (args.includes('--help') || args.includes('-h') || args[0] === 'help') {
  console.log('用法: dsh-plugin-bench run --config <e2e.config.mjs> [--runs N] [--baseline <base.config.mjs>] [--json] [--dry-run]')
  process.exit(0)
}
const sub = args[0] && !args[0].startsWith('--') ? args[0] : 'run'
if (sub !== 'run') {
  console.error('未知子命令: ' + sub + '\n用法: dsh-plugin-bench run --config <e2e.config.mjs> [--runs N] [--baseline <base.config.mjs>] [--json] [--dry-run]')
  process.exit(2)
}
const opt = (n, d) => {
  const i = args.indexOf('--' + n)
  return i >= 0 ? args[i + 1] : d
}
const known = new Set(['--config', '--runs', '--baseline', '--json', '--dry-run'])
const bad = args.find((a) => a.startsWith('-') && !known.has(a))
if (bad) {
  console.error('未知参数: ' + bad)
  process.exit(2)
}
const config = opt('config', 'e2e.config.mjs')
if (!existsSync(resolve(config))) {
  console.error('config 不存在: ' + resolve(config))
  process.exit(1)
}
if (args.includes('--dry-run')) {
  console.log('dry-run ok: config=' + resolve(config) + ' runs=' + Number(opt('runs', '1')))
  process.exit(0)
}

let r
try {
  r = runBench({ config, runs: Number(opt('runs', '1')), baseline: opt('baseline', null) })
} catch (e) {
  console.error(e.message || String(e))
  process.exit(1)
}
if (args.includes('--json')) {
  console.log(JSON.stringify(r, null, 2))
} else {
  const line = (title, s, pass, fail) =>
    '  ' + title + ': runs=' + s.runs + ' pass=' + pass + ' fail=' + fail + '  min=' + s.minMs + ' mean=' + s.meanMs + ' p50=' + s.p50Ms + ' p95=' + s.p95Ms + ' max=' + s.maxMs + ' ms'
  console.log('bench: ' + r.config)
  console.log(line('main', r.main.stats, r.main.pass, r.main.fail))
  if (r.baseline) {
    console.log(line('base', r.baseline.stats, r.baseline.pass, r.baseline.fail))
    console.log('  delta: mean=' + r.baseline.deltaMeanMs + ' ms, p95=' + r.baseline.deltaP95Ms + ' ms（main - base）')
  }
}
process.exit(r.main.fail ? 1 : 0)
