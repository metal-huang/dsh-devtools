#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'

const ROOT = join(import.meta.dirname, '..')

function run(command, args) {
  const result = spawnSync(command, args, {
    cwd: ROOT,
    stdio: 'inherit',
    // Windows 的 pnpm 是 .cmd；这里只运行下方固定参数，不拼接外部输入。
    shell: process.platform === 'win32',
  })
  if (result.error) {
    console.error(`✗ ${command} 启动失败：${result.error.message}`)
    process.exit(1)
  }
  if (result.status !== 0) {
    console.error(`✗ ${command} ${args.join(' ')} 失败，退出状态：${result.status}`)
    process.exit(result.status ?? 1)
  }
}

run('pnpm', ['exec', 'changeset', 'version'])
run('pnpm', ['install', '--lockfile-only', '--ignore-scripts'])
