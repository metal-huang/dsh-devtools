#!/usr/bin/env node
// dsh-plugin-diagnose：诊断"插件装了但没生效"。文件级检查（跨版本稳定）+ 版本探测 + 官方 dump 补充。
import { basename } from 'node:path'
import { runFileChecks, detectVersion, runDsh, extractWarnings } from '../src/index.mjs'

const args = process.argv.slice(2)
const opt = (n, d) => {
  const i = args.indexOf('--' + n)
  return i >= 0 ? args[i + 1] : d
}
const profileDir = opt('profile-dir', process.cwd())
const plugin = opt('plugin', null)
const dsh = opt('dsh', null)
const doDump = args.includes('--dump')

console.log('doctor: profile=' + profileDir + (plugin ? '  plugin=' + plugin : ''))
if (dsh) {
  const v = detectVersion(dsh)
  console.log('doctor: DSH version=' + (v.version || '(未知)') + (v.ok ? '' : '  ⚠ 版本探测失败'))
}

const r = runFileChecks(profileDir, { plugin })
for (const c of r.checks) {
  const mark = c.status === 'ok' ? '✓' : c.status === 'warn' ? '⚠' : '✗'
  console.log('  ' + mark + ' ' + c.name + (c.detail ? '  ' + c.detail : '') + (c.fix ? '   → ' + c.fix : ''))
}

if (doDump) {
  console.log('\n[官方 --dump-config 补充]')
  if (!dsh) {
    console.log('  ⚠ 未提供 --dsh，跳过 dump')
  } else {
    const pname = basename(profileDir)
    const res = runDsh(dsh, ['--profile', pname, '--dump-config'])
    const hasOut = (res.stdout || '').trim().length > 0
    if (res.status !== 0 && !hasOut) {
      const first = String(res.stderr || res.stdout || '').split('\n').filter(Boolean)[0] || 'unknown'
      console.log('  ⚠ --dump-config 不可用（' + first.trim() + '）→ 仅文件级检查')
    } else {
      const warns = extractWarnings(res)
      if (warns.length) warns.forEach((w) => console.log('  ⚠ dump: ' + w))
      else console.log('  ✓ dump 无 patch 警告')
    }
  }
}

console.log('\n=== 结论: ' + (r.issues.length ? '✗ ' + r.issues.length + ' 个问题' : '✓ 健康') + (r.notes.length ? '  ⚠ ' + r.notes.length : '') + ' ===')
process.exit(r.issues.length ? 1 : 0)
