#!/usr/bin/env node
// dsh-plugin-scaffold-kit：生成新 DSH 插件仓库骨架（host-tool / ui-panel / fullstack）。
import { DEFAULT_SLOT, SCAFFOLD_TEMPLATES, initScaffold } from '../src/index.mjs'

const USAGE = `用法: dsh-plugin-scaffold-kit init [--dir <目标目录>] [--name <包名>] [--template <${SCAFFOLD_TEMPLATES.join('|')}>] [--id <bundleId>] [--slot <slotName>] [--force]`
const args = process.argv.slice(2)
if (args.includes('--help') || args.includes('-h') || args[0] === 'help') {
  console.log(USAGE)
  process.exit(0)
}
const sub = args[0] && !args[0].startsWith('--') ? args[0] : 'init'
if (sub !== 'init') {
  console.error('未知子命令: ' + sub + '\n' + USAGE)
  process.exit(2)
}
const opt = (n, d) => {
  const i = args.indexOf('--' + n)
  return i >= 0 ? args[i + 1] : d
}
const known = new Set(['--dir', '--name', '--template', '--id', '--slot', '--force'])
const bad = args.find((a) => a.startsWith('-') && !known.has(a))
if (bad) {
  console.error('未知参数: ' + bad)
  process.exit(2)
}

try {
  const r = initScaffold({
    dir: opt('dir', '.'),
    name: opt('name', '@local/my-plugin'),
    template: opt('template', 'ui-panel'),
    id: opt('id'),
    slot: opt('slot', DEFAULT_SLOT),
    force: args.includes('--force'),
  })
  console.log(`scaffold 完成 -> ${r.target}  (template=${r.template}, bundleId=${r.bundleId})`)
  console.log('写入: ' + r.written.join(', '))
  if (r.skipped.length) console.log('跳过(已存在): ' + r.skipped.join(', '))
  console.log('\n下一步：')
  console.log('  cd ' + r.target)
  console.log('  pnpm install && pnpm test')
  console.log('  npx dsh-plugin-toolchain verify --dir . --unit --load')
} catch (e) {
  console.error(e.message || String(e))
  process.exit(1)
}
