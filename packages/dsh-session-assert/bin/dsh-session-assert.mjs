#!/usr/bin/env node
// dsh-session-assert <sessionFileOrDir> [--expect-turn-end] [--expect-assistant] [--contains <text>] [--json]
import { readSessionLog, hasTurnEnd, hasAssistant, containsText } from '../src/index.mjs'

const USAGE =
  '用法: dsh-session-assert <sessionFileOrDir> [--expect-turn-end] [--expect-assistant] [--contains <text>] [--json]'
const args = process.argv.slice(2)
if (args.includes('--help') || args.includes('-h')) {
  console.log(USAGE)
  process.exit(0)
}
const opt = (n, d) => {
  const i = args.indexOf('--' + n)
  return i >= 0 ? args[i + 1] : d
}
const valueFlags = new Set(['--contains'])
const known = new Set(['--expect-turn-end', '--expect-assistant', '--contains', '--json', '--help', '-h'])
const bad = args.find((a) => a.startsWith('-') && !known.has(a))
if (bad) {
  console.error('未知参数: ' + bad + '\n' + USAGE)
  process.exit(2)
}
if (args.includes('--contains') && (opt('contains') === undefined || String(opt('contains')).startsWith('-'))) {
  console.error('--contains 缺值\n' + USAGE)
  process.exit(2)
}
// 位置参数：排除 flag 及其取值
const positionals = []
for (let i = 0; i < args.length; i++) {
  const a = args[i]
  if (a.startsWith('-')) {
    if (valueFlags.has(a)) i++
    continue
  }
  positionals.push(a)
}
if (positionals.length !== 1) {
  console.error((positionals.length ? '多余/非法位置参数: ' + positionals.join(' ') : '缺少 <sessionFileOrDir>') + '\n' + USAGE)
  process.exit(2)
}
const path = positionals[0]

let log
try {
  log = readSessionLog(path)
} catch (e) {
  console.error('读取会话日志失败: ' + (e.message || e))
  process.exit(1)
}
const checks = {
  events: log.events.length,
  turnEnd: hasTurnEnd(log.events),
  assistant: hasAssistant(log.events),
  contains: args.includes('--contains') ? containsText(log.events, opt('contains')) : null,
}
const failures = []
if (args.includes('--expect-turn-end') && !checks.turnEnd) failures.push('缺 turn/end')
if (args.includes('--expect-assistant') && !checks.assistant) failures.push('缺 assistant')
if (args.includes('--contains') && !checks.contains) failures.push('未包含文本: ' + opt('contains'))

if (args.includes('--json')) {
  console.log(JSON.stringify({ file: log.file, checks, failures }, null, 2))
} else {
  console.log('session: ' + log.file)
  console.log(
    '  events=' + checks.events + ' turnEnd=' + checks.turnEnd + ' assistant=' + checks.assistant + (checks.contains === null ? '' : ' contains=' + checks.contains),
  )
  console.log('\n=== ' + (failures.length ? '✗ ' + failures.join('; ') : '✓ 断言通过') + ' ===')
}
process.exit(failures.length ? 1 : 0)
