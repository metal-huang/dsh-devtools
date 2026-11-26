// 可复用的 profile/插件检查（文件级，跨 DSH 版本稳定）。
// doctor 与 compat 共用；返回结构化 checks（ok/warn/bad），bad 计入 issues。
import { readFileSync, existsSync, realpathSync } from 'node:fs'
import { join } from 'node:path'

export function readJson(p) {
  try {
    return JSON.parse(readFileSync(p, 'utf8'))
  } catch {
    return null
  }
}

/**
 * 从 package.json 推断客户端产物路径。
 * 支持 exports["./client"] 的多种写法：字符串、{default|import|require} 条件对象、数组回退。
 * @returns 相对路径，或 null（无法判断）
 */
export function clientEntryPath(pkg) {
  const c = pkg && pkg.exports && pkg.exports['./client']
  const pick = (v) => {
    if (typeof v === 'string') return v
    if (Array.isArray(v)) {
      for (const x of v) {
        const p = pick(x)
        if (p) return p
      }
      return null
    }
    if (v && typeof v === 'object') {
      for (const k of ['default', 'import', 'require', 'node']) {
        const p = pick(v[k])
        if (p) return p
      }
    }
    return null
  }
  const rel = pick(c)
  return typeof rel === 'string' ? rel.replace(/^\.\//, '') : null
}

export function runFileChecks(profileDir, { plugin = null } = {}) {
  const checks = []
  const issues = []
  const notes = []
  const add = (status, name, detail = '', fix = '') => {
    checks.push({ status, name, detail, fix })
    if (status === 'bad') issues.push(name)
    if (status === 'warn') notes.push(name)
  }
  const profPkg = readJson(join(profileDir, 'package.json'))
  if (!profPkg) {
    add('bad', 'profile package.json', join(profileDir, 'package.json'), '检查 profile 目录')
    return { profileDir, plugin, checks, issues, notes }
  }
  const deps = profPkg.dependencies || {}
  const targets = plugin ? [plugin] : Object.keys(deps)
  for (const name of targets) {
    const dep = deps[name]
    if (!dep) {
      add(
        'bad',
        `${name} 未在 profile dependencies 声明`,
        '',
        `dsh plugin --profile <p> add ${name}`,
      )
      continue
    }
    add('ok', `${name} 声明依赖`, dep)
    const inst = join(profileDir, 'node_modules', name)
    let real = null
    if (!existsSync(inst)) {
      add('bad', `${name} 未安装（node_modules 无此包）`, inst, '重装该插件')
    } else {
      try {
        real = realpathSync(inst)
        add('ok', `${name} 已安装`, real)
      } catch {
        add('bad', `${name} 符号链接悬空`, inst, '重建 link / 重新 build+release 后重装')
      }
    }
    if (!real) continue
    const pkg = readJson(join(real, 'package.json'))
    if (!pkg) {
      add('bad', `${name} package.json 读不到`, real, '检查包完整性')
      continue
    }
    add('ok', `${name} 包版本`, `${pkg.name}@${pkg.version}`)
    const dsh = pkg.dsh || {}
    const bundle = dsh.bundle
    if (bundle) add('ok', `${name} dsh.bundle`, 'declared')
    else add('warn', `${name} 无 dsh.bundle`, '', '确认是 DSH 插件包')
    const patchRel = bundle && typeof bundle.patch === 'string' ? bundle.patch : null
    if (patchRel) {
      if (existsSync(join(real, patchRel))) add('ok', `${name} cordis patch`, patchRel)
      else
        add('bad', `${name} cordis patch 文件缺失`, patchRel, '检查 package.json files/patch 路径')
    }
    // 只有**显式声明**客户端入口才算 UI 插件：dsh.client，或 exports["./client"]。
    // 不能把 exports["."] 当 client 标志——bundle 插件的 "." 常指向 host 入口（./index.js），
    // 那样会误报 "client.js 缺失（UI 不显示）"。
    const clientCfg = bundle ? dsh.client || (pkg.exports && pkg.exports['./client']) : null
    if (clientCfg) {
      // 不能硬编码查根目录 client.js：真实插件的产物可能在 ./lib/client.js，
      // 或 exports["./client"] 直接指向某个文件。优先按声明的路径检查。
      const declared = clientEntryPath(pkg)
      const target = declared && existsSync(join(real, declared)) ? declared : null
      if (target) add('ok', `${name} client 产物`, target)
      else if (existsSync(join(real, 'client.js')))
        add('ok', `${name} client 产物 client.js`, 'exists')
      else
        add(
          'bad',
          `${name} client 产物缺失（UI 不显示）`,
          declared || 'client.js',
          '在插件目录执行 build',
        )
    }
  }
  return { profileDir, plugin, checks, issues, notes }
}
