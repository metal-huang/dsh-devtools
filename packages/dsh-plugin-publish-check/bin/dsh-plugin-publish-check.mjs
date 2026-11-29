#!/usr/bin/env node
import { checkPublish } from '../src/index.mjs'

const USAGE = '用法: dsh-plugin-publish-check check --dir <pluginDir> [--json] [--pack]'
const args = process.argv.slice(2)
if (args.includes('--help') || args.includes('-h')) {
  console.log(USAGE)
  process.exit(0)
}
const sub = args[0] && !args[0].startsWith('--') ? args[0] : null
if (sub !== 'check') {
  console.error(USAGE)
  process.exit(2)
}
const opt = (n, d) => {
  // 同时支持 `--dir X` 和 `--dir=X`：此前只认空格写法，等号写法会静默退回默认值。
  const eq = args.find((a) => a.startsWith('--' + n + '='))
  if (eq !== undefined) return eq.slice(n.length + 3)
  const i = args.indexOf('--' + n)
  return i >= 0 ? args[i + 1] : d
}
const dir = opt('dir', '.')
if (dir === undefined || String(dir).startsWith('-')) {
  console.error('--dir 缺值\n' + USAGE)
  process.exit(2)
}
const r = checkPublish(dir, { pack: args.includes('--pack') })
if (args.includes('--json')) {
  console.log(JSON.stringify(r, null, 2))
} else {
  console.log('release check: ' + r.dir)
  for (const c of r.checks) {
    const mark = c.status === 'ok' ? '✓' : c.status === 'warn' ? '⚠' : '✗'
    console.log('  ' + mark + ' ' + c.name + (c.detail ? '  ' + c.detail : '') + (c.fix ? '   → ' + c.fix : ''))
  }
  console.log('\n=== ' + (r.errors.length ? '✗ ' + r.errors.length + ' 错误' : '✓ 通过') + (r.warnings.length ? '  ⚠ ' + r.warnings.length + ' 警告' : '') + ' ===')
}
process.exit(r.errors.length ? 1 : 0)
