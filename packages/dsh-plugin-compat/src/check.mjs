// compat check：只判当前环境能否用（轻量、随主版本）——不做历史多版本矩阵/台账。
// verdict：OK(在 testedOn 里) / WARN(在 engines.dsh 范围内但未列 testedOn) / UNSUPPORTED(低于下限) / UNKNOWN(探测不到版本)
// 并跑一次极小自测（能否用官方 --dump-config 组合出 profile）确认工具在本环境真能跑（L1）。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { detectVersion } from './version.mjs'
import { probeProfile } from './capabilities.mjs'

function parseVer(v) {
  const m = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(String(v || '').trim())
  if (!m) return null
  return { s: String(v).trim(), major: +m[1], minor: +m[2], patch: +m[3], pre: m[4] ? m[4].split('.') : [] }
}
function cmpPre(a, b) {
  if (!a.length && !b.length) return 0
  if (!a.length) return 1 // release > prerelease
  if (!b.length) return -1
  const n = Math.max(a.length, b.length)
  for (let i = 0; i < n; i++) {
    const x = a[i]
    const y = b[i]
    if (x === undefined) return -1
    if (y === undefined) return 1
    const xn = /^\d+$/.test(x)
    const yn = /^\d+$/.test(y)
    if (xn && yn) {
      if (+x !== +y) return +x < +y ? -1 : 1
    } else if (x !== y) return x < y ? -1 : 1
  }
  return 0
}
/** 简易 semver 比较（够用于 0.x 的下限判定）。 */
export function compareVer(a, b) {
  for (const k of ['major', 'minor', 'patch']) if (a[k] !== b[k]) return a[k] < b[k] ? -1 : 1
  return cmpPre(a.pre, b.pre)
}

export function compatCheck({ dshCli, profile = 'web' } = {}) {
  const cli = dshCli || process.env.DSH_CLI || (process.platform === 'win32' ? 'dsh.cmd' : 'dsh')
  const pkg = JSON.parse(readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8'))
  const range = (pkg.engines && pkg.engines.dsh) || null
  const testedOn = pkg.dshTestedOn || []
  const v = detectVersion(cli)
  const current = parseVer(v.version)
  const minStr = range ? String(range).replace(/^>=?\s*/, '').trim() : null
  const min = minStr ? parseVer(minStr) : null
  const inRange = current && min ? compareVer(current, min) >= 0 : true
  const exactTested = !!v.version && testedOn.includes(v.version)
  let verdict
  if (!v.ok || !current) verdict = 'UNKNOWN'
  else if (!inRange) verdict = 'UNSUPPORTED'
  else if (exactTested) verdict = 'OK'
  else verdict = 'WARN'
  let selfTest = { ok: false }
  try {
    const cap = probeProfile(cli, profile)
    selfTest = { ok: cap.dumpConfig.supported, dumpLines: cap.dumpConfig.lines, schemaLines: cap.dumpSchema.lines }
  } catch (e) {
    selfTest = { ok: false, error: String((e && e.message) || e) }
  }
  const ok = (verdict === 'OK' || verdict === 'WARN') && selfTest.ok
  return { dshCli: cli, version: v.version, versionOk: v.ok, enginesRange: range, testedOn, verdict, selfTest, ok }
}
