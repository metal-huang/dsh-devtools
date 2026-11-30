#!/usr/bin/env node
// dsh-isolated-env CLI：清理残留临时 home / 查看并发槽状态。
//   dsh-isolated-env clean [--older-than <分钟>] [--dry-run] [--legacy --yes]
//   dsh-isolated-env slots
import { sweep, defaultSlots, OWN_PREFIXES, resetSlots } from '../src/index.mjs'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const USAGE = `用法:
  dsh-isolated-env clean [--older-than <分钟>] [--dry-run]   清理有有效 marker 的残留临时 home
  dsh-isolated-env clean --legacy --dry-run                  预览无 marker 的旧目录（坏 marker 仍保留）
  dsh-isolated-env clean --legacy --yes --older-than <分钟>  真删旧目录；分钟数必须 >0
  dsh-isolated-env slots                                     显示全局并发槽占用
  dsh-isolated-env reset-slots                               槽被残留文件卡住时重置
环境变量: DSH_E2E_MAX_PARALLEL 覆盖默认槽位（0 = 不限制）
说明: 调用方指定的 home（DSH_E2E_HOME / opts.home）会被登记为用户资产，本库 clean 会跳过。`

const args = process.argv.slice(2)
if (args.length === 0 || args.includes('--help') || args.includes('-h')) {
  console.log(USAGE)
  process.exit(args.length === 0 ? 2 : 0)
}
const opt = (n, d) => {
  const i = args.indexOf('--' + n)
  return i >= 0 ? args[i + 1] : d
}
const sub = args[0]

if (sub === 'clean') {
  const min = Number(opt('older-than', '0'))
  if (!Number.isFinite(min) || min < 0) {
    console.error('--older-than 需为非负分钟数\n' + USAGE)
    process.exit(2)
  }
  const dryRun = args.includes('--dry-run')
  const legacy = args.includes('--legacy')
  const yes = args.includes('--yes')
  if (legacy && !dryRun && (!yes || min <= 0)) {
    console.error('legacy 真删必须同时指定 --yes 和 --older-than <大于 0 的分钟数>\n' + USAGE)
    process.exit(2)
  }
  const r = await sweep({ olderThanMs: min * 60000, dryRun, allowLegacyUnowned: legacy })
  console.log(`前缀: ${OWN_PREFIXES.join(', ')}`)
  const reasons = r.skippedReasons || {}
  const byReason = Object.values(reasons).reduce((a, k) => ((a[k] = (a[k] || 0) + 1), a), {})
  const detail = Object.entries(byReason)
    .map(([k, v]) => `${k}=${v}`)
    .join(' ')
  const planned = r.wouldRemove || []
  console.log(
    r.dryRun
      ? `计划清理: ${planned.length} 个（dry-run，未删除），跳过: ${r.skipped.length} 个${detail ? '（' + detail + '）' : ''}，实际释放 ${(r.freedBytes / 1024 / 1024).toFixed(1)}MB`
      : `已清理: ${r.removed.length} 个，跳过: ${r.skipped.length} 个${detail ? '（' + detail + '）' : ''}，释放 ${(r.freedBytes / 1024 / 1024).toFixed(1)}MB`,
  )
  console.log(
    '  跳过原因: user-home=已登记 / in-use=正在运行 / too-new=未到年龄 / git-repository=含 .git / missing-owner-marker=无 marker / invalid-owner-marker=坏 marker / rm-failed=删除失败 / error=读取失败',
  )
  for (const n of r.dryRun ? planned : r.removed) console.log('  - ' + n)
  const failed = Object.values(reasons).some(
    (reason) => reason === 'rm-failed' || reason === 'error',
  )
  process.exit(failed ? 1 : 0)
}

if (sub === 'slots') {
  const slots = defaultSlots()
  const dir = join(tmpdir(), 'dsh-e2e-slots')
  let used = 0
  try {
    const names = await readdir(dir)
    used = names.filter((n) => n.startsWith('slot-')).length
  } catch {}
  console.log(`并发槽: 已用 ${used} / 容量 ${slots || '不限'}（DSH_E2E_MAX_PARALLEL 可覆盖）`)
  process.exit(0)
}

if (sub === 'reset-slots') {
  // 只处理 slot-*；有活 PID 会拒绝，登记文件与 registry 锁原样保留。
  const r = await resetSlots()
  console.log(
    r.existed
      ? `已处理并发槽: ${r.dir}（扫描 ${r.scanned}，回收 ${r.reclaimed}，保留 ${r.retained}）`
      : '无槽目录（无需重置）',
  )
  process.exit(0)
}

console.error('未知子命令: ' + sub + '\n' + USAGE)
process.exit(2)
