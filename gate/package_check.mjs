// 发布契约门禁：在 lint/测试之前拦截“本地看着正常，发到 npm 才坏”的包元数据问题。
// 与 consumer_smoke 分工：这里做零网络的静态不变量；consumer_smoke 做真实安装与执行。
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { checkPublish } from 'dsh-plugin-publish-check'
import { ROOT } from './lib.mjs'

const PKG_ROOT = join(ROOT, 'packages')
const rootPkg = readJson(join(ROOT, 'package.json'))
const rootRepo = rootPkg.repository?.url
const failures = []

function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'))
}

function fail(pkg, message) {
  failures.push(`${pkg}: ${message}`)
}

function hasConsumerResolveEntry(pkg) {
  const root = typeof pkg.exports === 'string' ? pkg.exports : pkg.exports?.['.']
  // 本仓库要求包能被 ESM import 和 CJS require.resolve 双向发现（bench 依赖后者定位 e2e）。
  // 支持字符串、数组回退和 {node:{require/default}} 这类嵌套条件；types/import 单独存在不算 CJS 入口。
  const walk = (value) => {
    if (typeof value === 'string') return true
    if (Array.isArray(value)) return value.some(walk)
    if (!value || typeof value !== 'object') return false
    if (typeof value.default === 'string' || typeof value.require === 'string') return true
    return Object.entries(value).some(
      ([key, child]) => key !== 'types' && key !== 'import' && walk(child),
    )
  }
  return walk(root)
}

function checkIdentity(pkg, name) {
  // OIDC 会严格比对 provenance 里的仓库与 package.json repository；不一致直接 ENEEDAUTH。
  if (pkg.repository?.url !== rootRepo) fail(name, `repository.url 必须等于 ${rootRepo}`)
  if (pkg.publishConfig?.registry !== 'https://registry.npmjs.org/') {
    fail(name, 'publishConfig.registry 必须显式指向 https://registry.npmjs.org/')
  }
  if (pkg.publishConfig?.access !== 'public') fail(name, 'publishConfig.access 必须为 public')
  if (!pkg.engines?.node) fail(name, '缺 engines.node（zstd/OIDC 均有 Node 下限）')
}

function checkConsumerContract(pkg, name) {
  if (!hasConsumerResolveEntry(pkg)) {
    fail(name, 'exports["."] 缺 default/require 条件，CJS require.resolve 会失败')
  }
  // bin 即使没写进 files，npm 也会强制打包；覆盖情况由 consumer_smoke 的真实 pack 验证，不做误报。
}

function checkRepoContract(dirName, pkg) {
  const name = pkg.name || dirName
  const generic = checkPublish(join(PKG_ROOT, dirName))
  for (const error of generic.errors) fail(name, error)
  checkIdentity(pkg, name)
  checkConsumerContract(pkg, name)
  const expectedDir = `packages/${dirName}`
  if (pkg.repository?.directory !== expectedDir)
    fail(name, `repository.directory 应为 ${expectedDir}`)
  if (
    existsSync(join(PKG_ROOT, dirName, 'README.zh-CN.md')) &&
    !pkg.files?.includes('README.zh-CN.md')
  ) {
    fail(name, '存在 README.zh-CN.md 但未列入 files，中文版不会进入 npm 包')
  }
}

const dirs = readdirSync(PKG_ROOT, { withFileTypes: true })
  .filter((d) => d.isDirectory() && existsSync(join(PKG_ROOT, d.name, 'package.json')))
  .map((d) => d.name)
for (const dirName of dirs)
  checkRepoContract(dirName, readJson(join(PKG_ROOT, dirName, 'package.json')))

if (failures.length) {
  console.error(`\npackage contracts failed (${failures.length}):`)
  for (const message of failures) console.error('  ✗ ' + message)
  process.exit(1)
}
console.log(
  `package contracts ok（${dirs.length} 个包：bin/shebang/files/exports/repository/OIDC 元数据）`,
)
