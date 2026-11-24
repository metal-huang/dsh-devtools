#!/usr/bin/env node
// dsh-plugin-compat：版本探测 / 跨版本能力指纹 / 可复用检查。
import { fingerprint, compareFingerprints, runFileChecks } from '../src/index.mjs'

const args = process.argv.slice(2)
const sub = args[0] || 'fingerprint'
const opt = (n, d) => {
  const i = args.indexOf('--' + n)
  return i >= 0 ? args[i + 1] : d
}
const all = (n) => {
  const out = []
  args.forEach((a, i) => {
    if (a === '--' + n && args[i + 1]) out.push(args[i + 1])
  })
  return out
}

if (sub === 'fingerprint') {
  const f = fingerprint({ dshCli: opt('dsh', 'dsh'), profile: opt('profile', 'web'), keepHome: args.includes('--keep-home') })
  console.log(JSON.stringify(f, null, 2))
  process.exit(f.versionOk ? 0 : 1)
} else if (sub === 'matrix') {
  const list = all('dsh')
  if (!list.length) {
    console.error('matrix 需要至少一个 --dsh <cli>')
    process.exit(2)
  }
  const fps = list.map((d) => fingerprint({ dshCli: d, profile: opt('profile', 'web') }))
  console.log(JSON.stringify({ fingerprints: fps, compare: compareFingerprints(fps) }, null, 2))
  process.exit(0)
} else if (sub === 'inspect') {
  const r = runFileChecks(opt('profile-dir', process.cwd()), { plugin: opt('plugin', null) })
  console.log(JSON.stringify(r, null, 2))
  process.exit(r.issues.length ? 1 : 0)
} else {
  console.error('未知子命令: ' + sub + '（fingerprint | matrix | inspect）')
  process.exit(2)
}
