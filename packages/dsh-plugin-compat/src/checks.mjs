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
      add('bad', `${name} 未在 profile dependencies 声明`, '', `dsh plugin --profile <p> add ${name}`)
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
      else add('bad', `${name} cordis patch 文件缺失`, patchRel, '检查 package.json files/patch 路径')
    }
    const clientCfg = bundle ? dsh.client || (pkg.exports && (pkg.exports['./client'] || pkg.exports['.'])) : null
    if (clientCfg) {
      if (existsSync(join(real, 'client.js'))) add('ok', `${name} client 产物 client.js`, 'exists')
      else add('bad', `${name} client.js 缺失（UI 不显示）`, '', '在插件目录执行 build')
    }
  }
  return { profileDir, plugin, checks, issues, notes }
}
