// 平台原生包 preflight：检测 node_modules 里被"另一个 OS"装过的原生可选包
// （如 jscpd-windows-* ↔ jscpd-linux-*），避免跨系统共用同一 node_modules 导致的迷之错误。
import { readdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const OSNAME = { win32: 'windows', darwin: 'darwin', linux: 'linux' }
const NATIVE_RE = /^(?:@[^/]+\/)?[^/]+-(windows|linux|darwin)-(x64|arm64|ia32)(?:-|$)/

function listEntries(nm) {
  const out = []
  for (const name of readdirSync(nm)) {
    if (name.startsWith('@')) {
      try {
        for (const s of readdirSync(join(nm, name))) out.push(name + '/' + s)
      } catch {}
    } else out.push(name)
  }
  return out
}

/** 返回问题数组（空=无问题）。 */
export function checkNative(dir) {
  const nm = join(dir, 'node_modules')
  if (!existsSync(nm)) return []
  const cur = OSNAME[process.platform] || process.platform
  const names = listEntries(nm)
  const problems = []
  for (const name of names) {
    const base = name.includes('/') ? name.split('/').pop() : name
    const m = NATIVE_RE.exec(base)
    if (m && m[1] !== cur) {
      problems.push({ type: 'wrong-os', pkg: name, detail: `${base} 属于 ${m[1]}，当前 OS=${cur}` })
    }
  }
  // jscpd 特例：已安装但缺当前平台原包
  if (names.includes('jscpd') && !names.some((n) => n.startsWith('jscpd-' + cur + '-'))) {
    problems.push({
      type: 'missing-current',
      pkg: 'jscpd',
      detail: `缺 jscpd-${cur}-*（当前平台原生包缺失）`,
    })
  }
  return problems
}

/** 有问题则抛错；供 gate 脚本调用。 */
export function assertNativePlatform(dir = process.cwd()) {
  const problems = checkNative(dir)
  if (!problems.length) return
  const msg = problems.map((p) => `  - ${p.pkg}: ${p.detail}`).join('\n')
  throw new Error(
    `平台原生包不匹配（node_modules 被另一个 OS 装过）：\n${msg}\n修复：在【当前系统】npm ci 重装；不要改 package.json。`,
  )
}

// CLI 入口：`node gate/preflight.mjs [dir]`。检查目录取第一个参数，默认当前目录
// （此前生成的脚本无参调用，总是查 cwd，导致 `init --dir X` 生成后在不同目录跑结果不一致）。
if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const target = process.argv[2] || process.cwd()
  const problems = checkNative(target)
  if (problems.length) {
    console.error('[preflight] 平台原生包不匹配（' + target + '）：')
    for (const p of problems) console.error('  - ' + p.pkg + ': ' + p.detail)
    console.error('  修复：在【当前系统】npm ci 重装；不要改 package.json / package-lock。')
    process.exit(1)
  }
  console.log('[preflight] ok（' + process.platform + '）')
}

/**
 * 生成给外部仓库用的 `gate/preflight.mjs` 源码（唯一真源；scaffold / gate init 共用）。
 * 与 checkNative 同一套语义：检测错平台原生包 + jscpd 缺当前平台包。
 */
export function renderPreflightScript() {
  return String.raw`// 平台原生包 preflight（由 dsh-plugin-gate-kit 生成 · 唯一真源）
import { readdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
const OSNAME = { win32: 'windows', darwin: 'darwin', linux: 'linux' }
const NATIVE_RE = /^(?:@[^/]+\/)?[^/]+-(windows|linux|darwin)-(x64|arm64|ia32)(?:-|$)/
export function checkNative(dir = process.cwd()) {
  const nm = join(dir, 'node_modules')
  if (!existsSync(nm)) return []
  const cur = OSNAME[process.platform] || process.platform
  const names = []
  for (const n of readdirSync(nm)) {
    if (n.startsWith('@')) { try { for (const s of readdirSync(join(nm, n))) names.push(n + '/' + s) } catch {} }
    else names.push(n)
  }
  const problems = []
  for (const name of names) {
    const base = name.includes('/') ? name.split('/').pop() : name
    const m = NATIVE_RE.exec(base)
    if (m && m[1] !== cur) problems.push({ type: 'wrong-os', pkg: name, detail: base + ' 属于 ' + m[1] + '，当前 OS=' + cur })
  }
  if (names.includes('jscpd') && !names.some((n) => n.startsWith('jscpd-' + cur + '-'))) {
    problems.push({ type: 'missing-current', pkg: 'jscpd', detail: '缺 jscpd-' + cur + '-*（当前平台原生包缺失）' })
  }
  return problems
}
if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const target = process.argv[2] || process.cwd()
  const problems = checkNative(target)
  if (problems.length) {
    console.error('[preflight] 平台原生包不匹配（' + target + '）：')
    for (const p of problems) console.error('  - ' + p.pkg + ': ' + p.detail)
    console.error('  修复：在【当前系统】npm ci 重装；不要改 package.json / package-lock。')
    process.exit(1)
  }
  console.log('[preflight] ok（' + process.platform + '）')
}
`
}
