#!/usr/bin/env node
// dsh-plugin-repro：收集复现包。
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { collectRepro } from '../src/index.mjs'

const USAGE = '用法: dsh-plugin-repro collect [--out <目录>] [--plugin <插件目录>] [--profile-dir <profile目录>] [--dsh <cli>] [--logs <e2e产物目录>] [--note <说明>]'
function parse(argv) {
  const o = { _: [] }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--') {
      o._.push(...argv.slice(i + 1))
      break
    }
    if (a.startsWith('--')) {
      let k = a.slice(2)
      let v
      const eq = k.indexOf('=')
      if (eq >= 0) {
        v = k.slice(eq + 1)
        k = k.slice(0, eq)
      } else if (argv[i + 1] !== undefined && !argv[i + 1].startsWith('-')) {
        v = argv[i + 1]
        i++
      }
      o[k] = v === undefined ? true : v
    } else o._.push(a)
  }
  return o
}
const o = parse(process.argv.slice(2))
if (o.help || o.h) {
  console.log(USAGE)
  process.exit(0)
}
const sub = o._[0] || 'collect'
if (sub !== 'collect' || o._.length > 1) {
  console.error('未知子命令/多余参数: ' + o._.join(' ') + '\n' + USAGE)
  process.exit(2)
}
const allowed = new Set(['out', 'plugin', 'profile-dir', 'dsh', 'logs', 'note', 'help', 'h'])
const bad = Object.keys(o).filter((k) => k !== '_' && !allowed.has(k))
if (bad.length) {
  console.error('未知参数: ' + bad.map((k) => '--' + k).join(', ') + '\n' + USAGE)
  process.exit(2)
}
for (const need of ['out', 'plugin', 'profile-dir', 'dsh', 'logs', 'note']) {
  if (o[need] === true || o[need] === '') {
    console.error('参数 --' + need + ' 缺值\n' + USAGE)
    process.exit(2)
  }
}
// 路径存在性校验（--dsh 必须是真实文件，杜绝把任意字符串丢进 shell）
for (const [k, label] of [
  ['plugin', '插件目录'],
  ['profile-dir', 'profile 目录'],
  ['logs', '日志目录'],
]) {
  if (o[k] && !existsSync(resolve(o[k]))) {
    console.error(label + '不存在: ' + resolve(o[k]))
    process.exit(1)
  }
}
if (o.dsh && !existsSync(resolve(o.dsh))) {
  console.error('--dsh 不是存在的文件: ' + resolve(o.dsh))
  process.exit(1)
}
try {
  const r = collectRepro({ out: o.out || '.', plugin: o.plugin || null, profileDir: o['profile-dir'] || null, dshCli: o.dsh || null, logs: o.logs || null, note: o.note || null })
  console.log('复现包已生成 -> ' + r.dir)
  console.log('文件: ' + r.files.join(', '))
} catch (e) {
  console.error(e.message || String(e))
  process.exit(1)
}
