#!/usr/bin/env node
// dsh-plugin-diagnose：诊断"插件装了但没生效"。文件级检查（跨版本稳定）+ 版本探测 + 官方 dump 补充。
import { basename, join } from 'node:path'
import { readFileSync } from 'node:fs'
import { runFileChecks, detectVersion, runDsh, extractWarnings } from '../src/index.mjs'

const USAGE =
  '用法: dsh-plugin-diagnose [--profile-dir <profile目录>] [--plugin <包名>] [--dsh <cli>] [--dump]'
const args = process.argv.slice(2)
if (args.includes('--help') || args.includes('-h')) {
  console.log(USAGE)
  process.exit(0)
}
const known = new Set(['--profile-dir', '--plugin', '--dsh', '--dump', '--help', '-h'])
const bad = args.find((a) => a.startsWith('-') && !known.has(a))
if (bad) {
  console.error('未知参数: ' + bad + '\n' + USAGE)
  process.exit(2)
}
const readOpt = (n, d) => {
  const i = args.indexOf('--' + n)
  if (i < 0) return d
  const v = args[i + 1]
  if (v === undefined || v.startsWith('-')) {
    console.error('--' + n + ' 缺值\n' + USAGE)
    process.exit(2)
  }
  return v
}
const profileDir = readOpt('profile-dir', process.cwd())
const plugin = readOpt('plugin', null)
const dsh = readOpt('dsh', null)
const doDump = args.includes('--dump')

// 拒绝多余/未知位置参数（只允许选项）。
const valueFlags = new Set(['--profile-dir', '--plugin', '--dsh'])
const positionals = args.filter((a, i) => !a.startsWith('-') && !valueFlags.has(args[i - 1]))
if (positionals.length) {
  console.error('多余/未知位置参数: ' + positionals.join(' ') + '\n' + USAGE)
  process.exit(2)
}

// 前置校验：必须是有 `dsh.profile` 标识的 profile 目录，避免对普通 Node 项目假报"健康"。
let profPkg = null
try {
  profPkg = JSON.parse(readFileSync(join(profileDir, 'package.json'), 'utf8'))
} catch {
  profPkg = null
}
if (!profPkg) {
  console.error('这不是 profile 目录（无 package.json）: ' + profileDir)
  process.exit(1)
}
if (!profPkg.dsh || !profPkg.dsh.profile) {
  console.error('这不是 profile 目录（package.json 缺 dsh.profile 标识）: ' + profileDir)
  process.exit(1)
}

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
