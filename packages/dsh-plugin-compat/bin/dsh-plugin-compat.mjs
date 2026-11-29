#!/usr/bin/env node
// dsh-plugin-compat：只做「当前环境能否用」判定（轻量、随主版本）。不做历史多版本矩阵/台账。
import { compatCheck } from '../src/check.mjs'

const args = process.argv.slice(2)
if (args.includes('--help') || args.includes('-h')) {
  console.log('用法: dsh-plugin-compat check [--dsh <cli>] [--profile web] [--json]')
  process.exit(0)
}
const knownFlags = new Set(['--dsh', '--profile', '--json'])
const badFlag = args.find((a) => a.startsWith('-') && !knownFlags.has(a))
if (badFlag) {
  console.error('未知参数: ' + badFlag + '\n用法: dsh-plugin-compat check [--dsh <cli>] [--profile web] [--json]')
  process.exit(2)
}
const sub = args[0] && !args[0].startsWith('--') ? args[0] : 'check'
const opt = (n, d) => {
  const i = args.indexOf('--' + n)
  return i >= 0 ? args[i + 1] : d
}
if (sub !== 'check') {
  console.error('用法: dsh-plugin-compat check [--dsh <cli>] [--profile web] [--json]')
  process.exit(2)
}
const r = compatCheck({
  dshCli: opt('dsh', process.env.DSH_CLI || (process.platform === 'win32' ? 'dsh.cmd' : 'dsh')),
  profile: opt('profile', 'web'),
})
if (args.includes('--json')) {
  console.log(JSON.stringify(r, null, 2))
} else {
  console.log('compat check:')
  console.log('  DSH version = ' + (r.version || '(unknown)') + '   engines.dsh=' + (r.enginesRange || '-'))
  console.log('  testedOn    = ' + (r.testedOn.length ? r.testedOn.join(', ') : '(none)'))
  console.log('  verdict     = ' + r.verdict)
  console.log('  self-test   = ' + (r.selfTest.ok ? 'ok (dump-config ok)' : 'FAIL ' + (r.selfTest.error || '')))
  console.log('\n=== ' + (r.ok ? '✓ ' + r.verdict : '✗ ' + r.verdict) + ' ===')
}
process.exit(r.ok ? 0 : 1)
