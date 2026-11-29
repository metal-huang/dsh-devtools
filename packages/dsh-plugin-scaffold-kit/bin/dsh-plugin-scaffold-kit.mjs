#!/usr/bin/env node
// dsh-plugin-scaffold-kit：生成新 DSH UI 插件仓库骨架。
import { initScaffold } from '../src/index.mjs'

const args = process.argv.slice(2)
if (args.includes('--help') || args.includes('-h') || args[0] === 'help') {
  console.log('用法: dsh-plugin-scaffold-kit init [--dir <目标目录>] [--name <包名>] [--id <bundleId>] [--slot <slotName>] [--force]')
  process.exit(0)
}
const sub = args[0] && !args[0].startsWith('--') ? args[0] : 'init'
if (sub !== 'init') {
  console.error('未知子命令: ' + sub + '\n用法: dsh-plugin-scaffold-kit init [--dir <目标目录>] [--name <包名>] [--id <bundleId>] [--slot <slotName>] [--force]')
  process.exit(2)
}
const opt = (n, d) => {
  const i = args.indexOf('--' + n)
  return i >= 0 ? args[i + 1] : d
}
const known = new Set(['--dir', '--name', '--id', '--slot', '--force'])
const bad = args.find((a) => a.startsWith('-') && !known.has(a))
if (bad) {
  console.error('未知参数: ' + bad)
  process.exit(2)
}

try {
  const r = initScaffold({ dir: opt('dir', '.'), name: opt('name', '@local/my-plugin'), id: opt('id'), slot: opt('slot', 'conversation.composer.dock'), force: args.includes('--force') })
  console.log('scaffold 完成 -> ' + r.target + '  (bundleId=' + r.bundleId + ')')
  console.log('写入: ' + r.written.join(', '))
  if (r.skipped.length) console.log('跳过(已存在): ' + r.skipped.join(', '))
  console.log('\n下一步：')
  console.log('  cd ' + r.target)
  console.log('  npm install && npm run build      # 生成 client.js')
  console.log('  npx dsh-plugin-publish-check check --dir .   # 发布体检')
  console.log('  npx dsh-plugin-e2e run                # 跑 e2e（需先 install-browser）')
} catch (e) {
  console.error(e.message || String(e))
  process.exit(1)
}
