// 发布体检：读包目录，检查"能不能发/发得好不好"。返回 {checks, errors, warnings}。
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

const readJson = (p) => {
  try {
    return JSON.parse(readFileSync(p, 'utf8'))
  } catch {
    return null
  }
}
const ARTICLE_EXT = /\.(js|mjs|cjs|json|d\.ts|ts)$/

/** 返回 targets（[label, rel]）里未被打进 tarball 的项；用于 --pack 拦"发布缺入口"。 */
export function entriesMissingFromTarball(targets, packedPaths) {
  const norm = (p) => String(p).replace(/^\.\//, '').replace(/\\/g, '/')
  const packed = new Set((packedPaths || []).map(norm))
  const missing = []
  for (const [label, rel] of targets) {
    if (!rel || rel.includes('*')) continue
    const want = norm(rel)
    if (!packed.has(want)) missing.push([label, want])
  }
  return missing
}

export function checkPublish(dir, { pack = false } = {}) {
  const checks = []
  const errors = []
  const warnings = []
  const add = (status, name, detail = '', fix = '') => {
    checks.push({ status, name, detail, fix })
    if (status === 'error') errors.push(name)
    if (status === 'warn') warnings.push(name)
  }
  const pjPath = join(dir, 'package.json')
  const pkg = readJson(pjPath)
  if (!pkg) {
    add('error', 'package.json', '读不到 ' + pjPath)
    return { dir, checks, errors, warnings }
  }
  if (pkg.name) add('ok', 'name', pkg.name)
  else add('error', 'name', '缺失')
  if (pkg.version) {
    if (pkg.version === '0.0.0') add('warn', 'version', '0.0.0（建议语义版本）', '改 0.1.0 起')
    else add('ok', 'version', pkg.version)
  } else add('error', 'version', '缺失')
  if (pkg.private === true) add('error', 'private', 'private:true 会阻止发布', '去掉 private 或设 false')
  else add('ok', 'private', '不是 private')
  const hasLicense = !!pkg.license || ['LICENSE', 'LICENSE.md', 'LICENSE.txt'].some((f) => existsSync(join(dir, f)))
  if (hasLicense) add('ok', 'license', pkg.license || 'LICENSE 文件')
  else add('warn', 'license', '无 license 字段/文件', '加 license 字段与 LICENSE')
  if (pkg.repository) {
    const url = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository.url || ''
    if (/<[^>]*>|your-org|example\.com/i.test(url)) add('warn', 'repository', '仍是占位符: ' + url, '发布前换真实仓库地址')
    else add('ok', 'repository', url)
  } else add('warn', 'repository', '缺失', '补 repository 与 directory')
  if (pkg.description) add('ok', 'description')
  else add('warn', 'description', '缺失')

  // 入口目标是否存在
  const targets = []
  if (typeof pkg.main === 'string') targets.push(['main', pkg.main])
  if (typeof pkg.types === 'string') targets.push(['types', pkg.types])
  if (pkg.bin) {
    if (typeof pkg.bin === 'string') targets.push(['bin', pkg.bin])
    else for (const k of Object.keys(pkg.bin)) targets.push(['bin:' + k, pkg.bin[k]])
  }
  if (pkg.exports) {
    const walk = (v, path) => {
      if (typeof v === 'string') {
        if (v.includes('*')) return // glob 导出无法静态 stat，跳过
        if (ARTICLE_EXT.test(v)) targets.push(['exports' + path, v])
      } else if (v && typeof v === 'object') {
        for (const k of Object.keys(v)) walk(v[k], path + '/' + k)
      }
    }
    walk(pkg.exports, '')
  }
  for (const [label, rel] of targets) {
    if (existsSync(join(dir, rel))) add('ok', label, rel)
    else add('error', label + ' 目标不存在', rel, '检查路径 / 先 build')
  }

  // files 项存在性
  if (Array.isArray(pkg.files)) {
    for (const f of pkg.files) {
      if (f.includes('*')) continue
      if (existsSync(join(dir, f.replace(/\/$/, '')))) add('ok', 'files: ' + f)
      else add('warn', 'files 项不存在: ' + f, '', '删掉该条或补目录')
    }
  }

  // DSH bundle
  const dsh = pkg.dsh || {}
  const bundle = dsh.bundle
  if (bundle) {
    add('ok', 'dsh.bundle')
    const patch = typeof bundle.patch === 'string' ? bundle.patch : null
    if (patch) {
      if (existsSync(join(dir, patch))) add('ok', 'dsh.bundle.patch', patch)
      else add('error', 'dsh.bundle.patch 文件缺失', patch)
    }
    const client = dsh.client || (pkg.exports && pkg.exports['./client'])
    if (client) {
      if (existsSync(join(dir, 'client.js'))) add('ok', 'client 产物 client.js')
      else add('error', 'client.js 缺失（UI 不显示）', '', '在插件目录 build')
    }
  } else {
    // 没有 dsh.bundle：属库/工具包（非 DSH 插件），不按插件规则要求 bundle。
    add('ok', '包类型', '非 DSH 插件包（无 dsh.bundle，按库/工具处理）')
  }

  // 运行时依赖：插件包要求无运行时依赖（bundle）；库/工具包有依赖是正常的。
  const deps = Object.keys(pkg.dependencies || {})
  if (bundle) {
    if (deps.length) add('warn', '运行时 dependencies', deps.length + ' 个: ' + deps.join(','), '确认可安装，或改为 build 时 bundle')
    else add('ok', '运行时 dependencies', '无')
  } else {
    add('ok', '运行时 dependencies', deps.length ? deps.length + ' 个（库/工具包，正常）' : '无')
  }

  if (pack) {
    const r = spawnSync('npm pack --dry-run --json', { cwd: dir, encoding: 'utf8', shell: true })
    if (r.status === 0) {
      let n = 0
      let packed = []
      try {
        const arr = JSON.parse(r.stdout)
        n = arr[0]?.files?.length ?? 0
        packed = (arr[0]?.files || []).map((f) => f.path)
      } catch {}
      add('ok', 'npm pack --dry-run', '可打包' + (n ? '，' + n + ' 个文件' : ''))
      const missing = entriesMissingFromTarball(targets, packed)
      if (missing.length) {
        for (const [label, want] of missing) add('error', 'tarball 缺少 ' + label, want, '把该文件纳入 files（或修正 exports/bin/main/types）')
      } else {
        add('ok', 'tarball 含入口文件', 'exports/bin/main/types 均被打包')
      }
    } else {
      add('error', 'npm pack --dry-run', (String(r.stderr || r.stdout || '').split('\n')[0] || 'failed').trim(), '先修打包错误')
    }
  }

  return { dir, checks, errors, warnings }
}
