#!/usr/bin/env node
// dsh-plugin-gate-kit：最小门禁引导（跨 OS 原生包 preflight + `init` 铺 gate/preflight.mjs）。
// 完整四层门禁（lint/dup/format/husky 棘轮）不在本包；本包只做"跨 OS 安全"这件刚需。
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkNative } from '../src/preflight.mjs'

/**
 * `init` 生成的 preflight 直接**读取本包实现源码**，而不是手抄一份副本。
 * 原因：手抄的模板曾漂移——只有 wrong-os、缺 missing-current、返回结构也不同（字符串数组 vs 对象数组），
 * 导致"生成的脚本"和"本包实际行为"不一致。现在生成物 = 实现，永远不会漂移。
 */
function buildPreflightTemplate() {
  const srcPath = fileURLToPath(new URL('../src/preflight.mjs', import.meta.url))
  const body = readFileSync(srcPath, 'utf8')
  return `// 平台原生包 preflight（由 dsh-plugin-gate-kit init 生成；内容直接来自 dsh-plugin-gate-kit 的实现，不会漂移）。
${body}`
}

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
  // 同时支持 `--dir X` 和 `--dir=X`：此前只认空格写法，等号写法会静默退回默认值。
  const eq = args.find((a) => a.startsWith('--' + n + '='))
  if (eq !== undefined) return eq.slice(n.length + 3)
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
    writeFileSync(target, buildPreflightTemplate())
    console.log('已写入：' + target)
  }
  console.log('\n接入建议：')
  console.log(
    "1) 在 dup 门禁脚本开头 `import { assertNativePlatform } from './preflight.mjs'; assertNativePlatform()`",
  )
  console.log('2) 或在 package.json 加 scripts: { "preflight": "node gate/preflight.mjs" }')
  process.exit(0)
} else if (sub === 'check') {
  const problems = checkNative(dir)
  console.log('gate check: ' + dir)
  console.log(
    '  ' +
      (problems.length ? '✗ preflight: ' + problems.length + ' 个平台包问题' : '✓ preflight: ok'),
  )
  const pieces = ['dup_check.mjs', 'lint_runner.mjs', 'format_check.mjs']
  const present = pieces.filter((f) => existsSync(join(dir, 'gate', f)))
  console.log(
    '  gate 组件已存在: ' +
      (present.length
        ? present.join(', ')
        : '（无，可用 dsh-plugin-gate-kit init 起步，或按所在项目的门禁方案铺设全套）'),
  )
  const pkg = readJson(join(dir, 'package.json')) || {}
  const scripts = Object.keys(pkg.scripts || {}).filter((s) => /check|dup|lint|format/.test(s))
  console.log('  package.json 相关 scripts: ' + (scripts.length ? scripts.join(', ') : '（无）'))
  process.exit(problems.length ? 1 : 0)
} else {
  console.error('未知子命令: ' + sub + '（preflight | init | check）')
  process.exit(2)
}
