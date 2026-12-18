/**
 * 平台原生包自检（preflight）：复用 dsh-plugin-gate-kit 的通用实现，避免本仓库再多一份拷贝。
 * 生成器（gate-kit init / scaffold 模板）里的 preflight 是"生成物"，必须自包含，不算重复实现。
 */
import { checkNative as kitsCheckNative } from 'dsh-plugin-gate-kit'
import { pathToFileURL } from 'node:url'

export function checkNative(dir) {
  return kitsCheckNative(dir)
}

/** 自检全部原生包；有问题则打印可操作提示并 exit(1)。 */
export function assertNativePlatform(dir = process.cwd()) {
  const problems = kitsCheckNative(dir)
  if (problems.length === 0) {
    console.log(`[preflight] 平台原生包 ok（${process.platform}）`)
    return
  }
  console.error('\n[preflight] 平台原生包不匹配：')
  for (const p of problems) console.error('  - ' + p.pkg + ': ' + p.detail)
  console.error(
    '  原因：node_modules 被另一个操作系统安装过（跨 OS 共用会按运行平台替换原生可选包）。',
  )
  console.error(
    '  修复：在【当前系统】运行 `pnpm install --frozen-lockfile` 重装；不要改 package.json / pnpm-lock.yaml。',
  )
  process.exit(1)
}

// 直接运行时自检
if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assertNativePlatform()
}
