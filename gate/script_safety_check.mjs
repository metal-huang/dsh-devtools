// 静态门禁：文档 / 技能 / 示例里的脚本严禁出现删除类命令，也严禁用 $home / $HOME 当变量名
// （PowerShell 里这是只读内置变量，赋值会静默失败并回落到真实用户目录 → 误删灾难）。
// 纯静态扫描：只读文件、不执行被扫描内容、不删除任何东西。
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { ROOT } from './lib.mjs'

const DANGEROUS = [
  { re: /\bRemove-Item\b/i, why: 'Remove-Item（删除命令）' },
  { re: /\brm\s+-[a-z]*r[a-z]*f\b/i, why: 'rm -rf' },
  { re: /\brm\s+-[a-z]*f[a-z]*r\b/i, why: 'rm -fr' },
  { re: /\b(rmdir|rd)\s+\/s\b/i, why: 'rmdir /s' },
  { re: /\$home\s*=/i, why: '$home =（PowerShell 只读内置变量陷阱）' },
  { re: /\$HOME\s*=/i, why: '$HOME =（PowerShell 只读内置变量陷阱）' },
]
// 同一行里本来就是在“明令禁止”的说明文字，不算违规。
const ALLOW = /严禁|禁止|不要|不得|切勿|勿用|forbid|must not|never|do not|don't/i

const TEXT_EXT = /\.(md|ps1|sh|bash|txt)$/i
const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  '.changeset',
  '.tmp',
  '.acl-diagnostics',
  '.gate',
])

const extraFiles = ['AGENTS.md', 'README.md', 'README.zh-CN.md'].map((f) => join(ROOT, f))
const scanRoots = [
  { dir: join(ROOT, 'docs') },
  { dir: join(ROOT, 'packages'), sub: /[\\/](skill|examples)[\\/]/ },
]

function* walk(dir) {
  let ents = []
  try {
    ents = readdirSync(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const e of ents) {
    const p = join(dir, e.name)
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) yield* walk(p)
    } else yield p
  }
}

const violations = []
function check(file) {
  if (!TEXT_EXT.test(file)) return
  let text
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    return
  }
  text.split(/\r?\n/).forEach((line, i) => {
    if (ALLOW.test(line)) return
    for (const { re, why } of DANGEROUS) {
      if (re.test(line)) {
        violations.push({
          file: relative(ROOT, file),
          line: i + 1,
          why,
          text: line.trim().slice(0, 160),
        })
        break
      }
    }
  })
}

for (const f of extraFiles) {
  try {
    if (statSync(f).isFile()) check(f)
  } catch {}
}
for (const { dir, sub } of scanRoots) {
  for (const p of walk(dir)) {
    if (!sub || sub.test(p)) check(p)
  }
}

if (violations.length) {
  console.error('script:safety 失败：文档/技能/示例里出现了删除类命令或 $home 变量。')
  console.error(
    '规则：外部脚本禁止手写删除，删目录一律交给库内 safeRemoveHome（它先断言位置、再列目录）。',
  )
  for (const v of violations) console.error(`  ${v.file}:${v.line}  [${v.why}]  ${v.text}`)
  console.error(
    `共 ${violations.length} 处。若确属“禁止这样做”的说明文字，请在同行包含 严禁/禁止/不要 等字样。`,
  )
  process.exit(1)
}
console.log('script:safety: 通过（文档/技能/示例无删除类命令、无 $home 变量陷阱）')
