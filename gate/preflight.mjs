/**
 * 平台原生包自检（preflight）。
 *
 * 背景：`node_modules` 若被两个操作系统共用（同一路径，如 Windows 的 D:\ 与 WSL 的 /mnt/d），
 * npm 会按"当前运行平台"去装 `optionalDependencies` 里的原生包（jscpd 的 windows/linux/darwin 变体），
 * 谁最后装谁覆盖 → 在另一个系统上跑门禁时就会拿到错误平台二进制、报"无法解析输出"之类的迷之错误。
 * 本脚本在跑 dup 门禁前自检：出现"非当前平台"或"缺当前平台"的原生包就明确报错并提示 `npm ci`。
 */
import { readdirSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const NM = join(ROOT, 'node_modules')
const OSNAME = { win32: 'windows', darwin: 'darwin', linux: 'linux' }
const CURRENT = OSNAME[process.platform] ?? process.platform

/** 依赖平台原生可选包的工具（新增此类工具时在此登记）。 */
const TOOLS = ['jscpd']

/**
 * @param {string} tool 工具名（如 jscpd）
 * @returns {string[]} 问题描述；空数组表示正常
 */
export function checkNative(tool) {
  const problems = []
  if (!existsSync(NM)) return problems
  const dirs = readdirSync(NM)
  const re = new RegExp(`^${tool}-(windows|darwin|linux)-`)
  const installed = dirs.filter((n) => re.test(n))
  const wrong = installed.filter((n) => !n.startsWith(`${tool}-${CURRENT}-`))
  const right = installed.filter((n) => n.startsWith(`${tool}-${CURRENT}-`))
  if (wrong.length > 0) {
    problems.push(
      `${tool}: 检测到非当前平台包 [${wrong.join(', ')}]（当前 OS=${process.platform}）`,
    )
  }
  if (right.length === 0 && existsSync(join(NM, tool))) {
    problems.push(`${tool}: 缺少当前平台原生包（应有 ${tool}-${CURRENT}-*）`)
  }
  return problems
}

/** 自检全部工具；有问题则打印可操作提示并 exit(1)。 */
export function assertNativePlatform() {
  const problems = TOOLS.flatMap((t) => checkNative(t))
  if (problems.length === 0) {
    console.log(`[preflight] 平台原生包 ok（${process.platform}）`)
    return
  }
  console.error('\n[preflight] 平台原生包不匹配：')
  for (const p of problems) console.error('  - ' + p)
  console.error(
    '  原因：node_modules 被另一个操作系统安装过（同一路径跨 OS 装包会按运行平台替换原生可选包）。',
  )
  console.error('  修复：在【当前系统】运行 `npm ci` 重装；不要改 package.json / package-lock。')
  process.exit(1)
}

// 直接运行时自检
if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  assertNativePlatform()
}
