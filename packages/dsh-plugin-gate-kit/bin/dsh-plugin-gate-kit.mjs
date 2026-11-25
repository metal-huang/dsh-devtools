#!/usr/bin/env node
// dsh-plugin-gate-kit：最小门禁引导（跨 OS 原生包 preflight + `init` 铺 gate/preflight.mjs）。
// 完整四层门禁（lint/dup/format/husky 棘轮）不在本包；本包只做"跨 OS 安全"这件刚需。
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { checkNative } from '../src/preflight.mjs'

const PREFLIGHT_TEMPLATE = `// 平台原生包 preflight（由 dsh-plugin-gate-kit init 生成）。
import { readdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
const OSNAME = { win32: 'windows', darwin: 'darwin', linux: 'linux' }
const NATIVE_RE = /^(?:@[^/]+\\/)?[^/]+-(windows|linux|darwin)-(x64|arm64|ia32)(?:-|$)/
const OS = OSNAME[process.platform] || process.platform
export function checkNative(dir = process.cwd()) {
  const nm = join(dir, 'node_modules')
  if (!existsSync(nm)) return []
  const names = []
  for (const n of readdirSync(nm)) {
    if (n.startsWith('@')) { try { for (const s of readdirSync(join(nm, n))) names.push(n + '/' + s) } catch {} }
    else names.push(n)
  }
  const problems = []
  for (const n of names) {
    const base = n.includes('/') ? n.split('/').pop() : n
    const m = NATIVE_RE.exec(base)
    if (m && m[1] !== OS) problems.push(n + ' 属于 ' + m[1] + '，当前 ' + OS)
  }
  return problems
}
export function assertNativePlatform(dir = process.cwd()) {
  const p = checkNative(dir)
  if (!p.length) return
  throw new Error('平台原生包不匹配：\\n  - ' + p.join('\\n  - ') + '\\n请在本系统 npm ci 重装。')
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const p = checkNative()
  if (p.length) { console.error('[preflight] ' + p.join('; ')); process.exit(1) }
  console.log('[preflight] ok（' + process.platform + '）')
}
`

const args = process.argv.slice(2)
const sub = args[0] || 'preflight'
const USAGE = `用法: dsh-plugin-gate-kit <preflight|init|check> [--dir <dir>]
  preflight  检测跨 OS 原生包错位（默认）
  init       写入 gate/preflight.mjs
  check      报告 preflight 与 gate 现状`
if (args.includes('--help') || args.includes('-h') || sub === 'help') {
  console.log(USAGE)
  process.exit(0)
}
const opt = (n, d) => {
  const i = args.indexOf('--' + n)
  return i >= 0 ? args[i + 1] : d
}
const dir = opt('dir', '.')
const readJson = (p) => {
  try {
    return JSON.parse(readFileSync(p, 'utf8'))
  } catch {
    return null
  }
}

if (sub === 'preflight') {
  const problems = checkNative(dir)
  if (!problems.length) {
    console.log('[preflight] ok（' + process.platform + '）')
    process.exit(0)
  }
  console.log('[preflight] 平台原生包不匹配：')
  problems.forEach((p) => console.log('  - ' + p.pkg + ': ' + p.detail))
  console.log('修复：在【当前系统】npm ci 重装；不要改 package.json/lock。')
  process.exit(1)
} else if (sub === 'init') {
  const gateDir = join(dir, 'gate')
  mkdirSync(gateDir, { recursive: true })
  const target = join(gateDir, 'preflight.mjs')
  if (existsSync(target)) {
    console.log('已存在：' + target + '（跳过）')
  } else {
    writeFileSync(target, PREFLIGHT_TEMPLATE)
    console.log('已写入：' + target)
  }
  console.log('\n接入建议：')
  console.log("1) 在 dup 门禁脚本开头 `import { assertNativePlatform } from './preflight.mjs'; assertNativePlatform()`")
  console.log('2) 或在 package.json 加 scripts: { "preflight": "node gate/preflight.mjs" }')
  process.exit(0)
} else if (sub === 'check') {
  const problems = checkNative(dir)
  console.log('gate check: ' + dir)
  console.log('  ' + (problems.length ? '✗ preflight: ' + problems.length + ' 个平台包问题' : '✓ preflight: ok'))
  const pieces = ['dup_check.mjs', 'lint_runner.mjs', 'format_check.mjs']
  const present = pieces.filter((f) => existsSync(join(dir, 'gate', f)))
  console.log('  gate 组件已存在: ' + (present.length ? present.join(', ') : '（无，可用 dsh-plugin-gate-kit init 起步，或按所在项目的门禁方案铺设全套）'))
  const pkg = readJson(join(dir, 'package.json')) || {}
  const scripts = Object.keys(pkg.scripts || {}).filter((s) => /check|dup|lint|format/.test(s))
  console.log('  package.json 相关 scripts: ' + (scripts.length ? scripts.join(', ') : '（无）'))
  process.exit(problems.length ? 1 : 0)
} else {
  console.error('未知子命令: ' + sub + '（preflight | init | check）')
  process.exit(2)
}
