// 发布体检：读包目录，检查"能不能发/发得好不好"及离线安全夹带风险。返回 {checks, errors, warnings, security}。
import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { clientEntryPath } from 'dsh-plugin-compat'
import { inspectPackageSecurity } from './security.mjs'

export {
  DEFAULT_NPM_REGISTRY,
  HIGH_RISK_NATIVE_DEPS,
  MEDIUM_RISK_EXACT_DEPS,
  MEDIUM_RISK_PREFIX_DEPS,
  auditNpmPackage,
  extractTarballSafe,
  inspectFileMagic,
  inspectPackageSecurity,
  inspectTransitiveInstallScripts,
  parseNpmSpec,
  resolveVersionFromPackument,
  satisfiesSemver,
} from './security.mjs'

const readJson = (p) => {
  try {
    return JSON.parse(readFileSync(p, 'utf8'))
  } catch {
    return null
  }
}
const ARTICLE_EXT = /\.(js|mjs|cjs|json|d\.ts|ts)$/
const JS_BIN_EXT = /\.(js|mjs|cjs)$/

/** 返回 bin 的 [命令名, 相对路径]；兼容字符串与对象两种 package.json 写法。 */
export function binEntries(pkg) {
  if (!pkg?.bin) return []
  if (typeof pkg.bin === 'string') {
    return [
      [
        String(pkg.name || 'bin')
          .split('/')
          .pop(),
        pkg.bin,
      ],
    ]
  }
  return Object.entries(pkg.bin)
}

/**
 * 检查 bin 的跨平台可执行性。仅“文件存在且进了 tarball”不够：
 * - POSIX 下 npx 的 .bin 软链直接执行目标，JS 文件没有 node shebang 会被当成 shell 脚本。
 * - `./bin/x.mjs` 现代 npm 发布时会自动规范化，但仍建议去掉 `./` 以兼容旧工具。
 */
export function checkBinContracts(dir, pkg, add) {
  for (const [name, rel] of binEntries(pkg)) {
    const label = 'bin:' + name
    if (typeof rel !== 'string' || !rel.trim()) {
      add('error', label + ' 路径为空', '', 'bin 必须指向实际 JS 文件')
      continue
    }
    if (rel.startsWith('./')) {
      add(
        'warn',
        label + ' 路径不应以 ./ 开头',
        rel,
        '建议改为 ' + rel.slice(2) + '（现代 npm 会自动规范化，但去掉 ./ 更兼容旧工具）',
      )
    }
    const file = join(dir, rel)
    if (!existsSync(file) || !JS_BIN_EXT.test(rel)) continue
    const firstLine = readFileSync(file, 'utf8')
      .replace(/^\uFEFF/, '')
      .split(/\r?\n/, 1)[0]
    if (firstLine !== '#!/usr/bin/env node') {
      add(
        'error',
        label + ' 缺少 node shebang',
        rel,
        '首行加 #!/usr/bin/env node（否则 POSIX 的 .bin 无法执行）',
      )
    } else {
      add('ok', label + ' shebang', firstLine)
    }
  }
}

/** glob -> 正则（支持 * 与 **），用于校验通配 exports 是否真的有匹配文件。 */
function globToRegExp(g) {
  const esc = String(g)
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '\u0000')
    .replace(/\*/g, '[^/]*')
    .replace(/\u0000/g, '.*')
  return new RegExp('^' + esc + '$')
}

/** 在 dir 下递归展开 glob（相对路径，正斜杠）。 */
export function expandGlob(dir, pattern) {
  const rel = String(pattern).replace(/^\.\//, '').replace(/\\/g, '/')
  const re = globToRegExp(rel)
  let all
  try {
    all = readdirSync(dir, { recursive: true })
  } catch {
    return []
  }
  return all.map((p) => String(p).replace(/\\/g, '/')).filter((p) => re.test(p))
}

/** 返回 targets（[label, rel]，rel 可为 glob）里未被打进 tarball 的项；用于 --pack 拦"发布缺入口"。 */
export function entriesMissingFromTarball(targets, packedPaths, dir) {
  const norm = (p) => String(p).replace(/^\.\//, '').replace(/\\/g, '/')
  const packed = new Set((packedPaths || []).map(norm))
  const missing = []
  for (const [label, rel] of targets) {
    if (!rel) continue
    const matches = String(rel).includes('*') ? (dir ? expandGlob(dir, rel) : []) : [norm(rel)]
    if (matches.length === 0) {
      missing.push([label, rel + '（无匹配文件）'])
      continue
    }
    for (const m of matches) {
      const want = norm(m)
      if (!packed.has(want)) missing.push([label, want])
    }
  }
  return missing
}

function collectEntryTargets(pkg) {
  const targets = []
  if (typeof pkg.main === 'string') targets.push(['main', pkg.main])
  if (typeof pkg.types === 'string') targets.push(['types', pkg.types])
  if (pkg.bin) {
    for (const [name, rel] of binEntries(pkg)) targets.push(['bin:' + name, rel])
  }
  if (pkg.exports) {
    const walk = (v, path) => {
      if (typeof v === 'string') {
        if (ARTICLE_EXT.test(v) || v.includes('*')) targets.push(['exports' + path, v])
      } else if (v && typeof v === 'object') {
        for (const k of Object.keys(v)) walk(v[k], path + '/' + k)
      }
    }
    walk(pkg.exports, '')
  }
  return targets
}

function checkMetadata(dir, pkg, add) {
  if (pkg.name) add('ok', 'name', pkg.name)
  else add('error', 'name', '缺失')
  if (pkg.version) {
    if (pkg.version === '0.0.0') add('warn', 'version', '0.0.0（建议语义版本）', '改 0.1.0 起')
    else add('ok', 'version', pkg.version)
  } else add('error', 'version', '缺失')
  if (pkg.private === true) {
    add('error', 'private', 'private:true 会阻止发布', '去掉 private 或设 false')
  } else add('ok', 'private', '不是 private')
  const hasLicense =
    !!pkg.license || ['LICENSE', 'LICENSE.md', 'LICENSE.txt'].some((f) => existsSync(join(dir, f)))
  if (hasLicense) add('ok', 'license', pkg.license || 'LICENSE 文件')
  else add('warn', 'license', '无 license 字段/文件', '加 license 字段与 LICENSE')
  if (pkg.repository) {
    const url = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository.url || ''
    if (/<[^>]*>|your-org|example\.com/i.test(url)) {
      add('warn', 'repository', '仍是占位符: ' + url, '发布前换真实仓库地址')
    } else add('ok', 'repository', url)
  } else add('warn', 'repository', '缺失', '补 repository 与 directory')
  if (pkg.description) add('ok', 'description')
  else add('warn', 'description', '缺失')
}

function checkFilesField(dir, pkg, add) {
  if (!Array.isArray(pkg.files)) return
  for (const f of pkg.files) {
    if (typeof f !== 'string') continue
    const trimmed = f.trim()
    if (!trimmed || trimmed.startsWith('!') || trimmed.includes('*')) continue
    if (existsSync(join(dir, trimmed.replace(/\/$/, '')))) add('ok', 'files: ' + f)
    else add('warn', 'files 项不存在: ' + f, '', '删掉该条或补目录')
  }
}

function checkDshBundle(dir, pkg, add) {
  const dsh = pkg.dsh || {}
  const bundle = dsh.bundle
  if (!bundle) {
    add('ok', '包类型', '非 DSH 插件包（无 dsh.bundle，按库/工具处理）')
    return false
  }
  add('ok', 'dsh.bundle')
  if (typeof bundle.patch === 'string') {
    if (existsSync(join(dir, bundle.patch))) add('ok', 'dsh.bundle.patch', bundle.patch)
    else add('error', 'dsh.bundle.patch 文件缺失', bundle.patch)
  }
  const client = dsh.client || (pkg.exports && pkg.exports['./client'])
  if (client) {
    const declared = clientEntryPath(pkg)
    if (declared && existsSync(join(dir, declared))) add('ok', 'client 产物', declared)
    else if (existsSync(join(dir, 'client.js'))) add('ok', 'client 产物 client.js', 'exists')
    else add('error', 'client 产物缺失（UI 不显示）', declared || 'client.js', '在插件目录 build')
  }
  return true
}

function checkFilesAndBundle(dir, pkg, add) {
  checkFilesField(dir, pkg, add)
  const hasBundle = checkDshBundle(dir, pkg, add)
  const deps = Object.keys(pkg.dependencies || {})
  if (!hasBundle) {
    add('ok', '运行时 dependencies', deps.length ? deps.length + ' 个（库/工具包，正常）' : '无')
    return
  }
  if (deps.length) {
    add(
      'warn',
      '运行时 dependencies',
      deps.length + ' 个: ' + deps.join(','),
      '确认可安装，或改为 build 时 bundle',
    )
  } else {
    add('ok', '运行时 dependencies', '无')
  }
}

let cachedNpmMajor = undefined

function detectNpmMajorVersion() {
  if (cachedNpmMajor !== undefined) return cachedNpmMajor
  const r = spawnSync('npm --version', { encoding: 'utf8', shell: true })
  const m = r.status === 0 ? /^(\d+)\./.exec(String(r.stdout || '').trim()) : null
  cachedNpmMajor = m ? Number(m[1]) : null
  return cachedNpmMajor
}

function findPosixNoopShell() {
  if (process.platform === 'win32') return null
  for (const candidate of ['/bin/true', '/usr/bin/true']) {
    if (existsSync(candidate)) return candidate
  }
  return null
}

function runBundledPacklistSync(dir) {
  const npmPkgDir = join(dirname(process.execPath), 'node_modules', 'npm')
  if (!existsSync(join(npmPkgDir, 'package.json'))) return null
  const script = [
    'const { createRequire } = require("node:module");',
    'const req = createRequire(process.env.DSH_PC_NPM_PKG);',
    'const Arborist = req("@npmcli/arborist");',
    'const packlist = req("npm-packlist");',
    'const dir = process.env.DSH_PC_TARGET_DIR;',
    '(async () => {',
    '  const arb = new Arborist({ path: dir });',
    '  const tree = await arb.loadActual();',
    '  const files = await packlist(tree, { path: dir });',
    '  process.stdout.write(JSON.stringify(files));',
    '})().catch((e) => { process.stderr.write(String(e?.message || e)); process.exit(1); });',
  ].join('\n')
  const r = spawnSync(process.execPath, ['-e', script], {
    cwd: dir,
    encoding: 'utf8',
    env: {
      ...process.env,
      DSH_PC_NPM_PKG: join(npmPkgDir, 'package.json'),
      DSH_PC_TARGET_DIR: dir,
    },
  })
  if (r.status !== 0) return null
  try {
    const parsed = JSON.parse(r.stdout)
    return Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

function recordPackedEntries(dir, targets, packed, add) {
  const n = packed.length
  add('ok', 'npm pack --dry-run', '可打包' + (n ? '，' + n + ' 个文件' : ''))
  const missing = entriesMissingFromTarball(targets, packed, dir)
  if (missing.length) {
    for (const [label, want] of missing) {
      add(
        'error',
        'tarball 缺少 ' + label,
        want,
        '把该文件纳入 files（或修正 exports/bin/main/types）',
      )
    }
  } else {
    add('ok', 'tarball 含入口文件', 'exports/bin/main/types 均被打包')
  }
  return packed
}

function trySafeLegacyPack(dir, pkg, targets, noopShell, add) {
  if (noopShell || !pkg?.scripts?.prepare) return { handled: false, packed: null }
  const npmMajor = detectNpmMajorVersion()
  if (npmMajor !== null && npmMajor >= 11) return { handled: false, packed: null }
  const safeFiles = runBundledPacklistSync(dir)
  if (safeFiles) return { handled: true, packed: recordPackedEntries(dir, targets, safeFiles, add) }
  add(
    'error',
    'npm pack --dry-run',
    '当前 Windows 环境 npm < 11 且目标包声明了 prepare 脚本，--ignore-scripts 无法阻止其执行',
    '升级 npm 至 >= 11（如 Node 24）后再运行 --pack',
  )
  return { handled: true, packed: null }
}

function parsePackDryRunFiles(stdout, add) {
  try {
    const arr = JSON.parse(stdout)
    return (arr[0]?.files || []).map((f) => f.path)
  } catch {
    add(
      'error',
      'npm pack --dry-run',
      '无法解析 npm pack --dry-run --json 输出',
      '检查生命周期脚本是否污染了 stdout',
    )
    return null
  }
}

function runPackDryRun(dir, pkg, targets, add) {
  // npm 10（Node 22 默认自带）的 pacote/DirFetcher 在 npm pack 时不检查 --ignore-scripts，
  // 仍会执行 prepare 生命周期脚本。POSIX 通过 --script-shell=/bin/true + --foreground-scripts=false
  // 零执行中和；Windows 且 npm < 11 且声明 prepare 时改走无脚本 npm-packlist 或 fail-closed。
  const noopShell = findPosixNoopShell()
  const legacy = trySafeLegacyPack(dir, pkg, targets, noopShell, add)
  if (legacy.handled) return legacy.packed

  const env = {
    ...process.env,
    npm_config_ignore_scripts: 'true',
    npm_config_foreground_scripts: 'false',
    ...(noopShell ? { npm_config_script_shell: noopShell } : {}),
  }
  const r = spawnSync('npm pack --dry-run --json --ignore-scripts --foreground-scripts=false', {
    cwd: dir,
    encoding: 'utf8',
    shell: true,
    env,
  })
  if (r.status !== 0) {
    add(
      'error',
      'npm pack --dry-run',
      (String(r.stderr || r.stdout || '').split('\n')[0] || 'failed').trim(),
      '先修打包错误',
    )
    return null
  }
  const packed = parsePackDryRunFiles(r.stdout, add)
  return packed ? recordPackedEntries(dir, targets, packed, add) : null
}

function recordSecurityChecks(sec, add) {
  let flagged = false
  if (sec.nativeBinaries.length > 0) {
    flagged = true
    const disguised = sec.nativeBinaries.filter((b) => b.disguised)
    const sample = sec.nativeBinaries
      .slice(0, 3)
      .map((b) => (b.disguised ? `${b.path}[魔数:${b.format}]` : b.path))
      .join(', ')
    const extra = disguised.length ? `（含 ${disguised.length} 个无/改后缀魔数命中）` : ''
    add(
      'warn',
      '包内含原生二进制',
      `${sec.nativeBinaries.length} 个${extra}: ${sample}`,
      '确认来源可信且确为跨平台必需',
    )
  }
  if (sec.scriptExecutables.length > 0) {
    flagged = true
    const sample = sec.scriptExecutables
      .slice(0, 3)
      .map((s) => s.path)
      .join(', ')
    add(
      'warn',
      '包内含可执行脚本',
      `${sec.scriptExecutables.length} 个: ${sample}`,
      '核查非 Node 可执行脚本用途',
    )
  }
  if (sec.hasInstallScript) {
    flagged = true
    add(
      'warn',
      '声明安装期生命周期脚本',
      Object.keys(sec.installScripts).join(', '),
      '安装时将执行外部代码，发布与消费均需审计',
    )
  }
  if (sec.hasNativeScriptRef) {
    flagged = true
    add(
      'warn',
      '脚本触发原生编译/预编译',
      Object.keys(sec.lifecycleScripts).join(', '),
      '检查原生构建链路',
    )
  }
  if (sec.hasNodeModulesInTarball) {
    flagged = true
    add(
      'warn',
      'tarball 夹带 node_modules/',
      'node_modules/',
      '检查 files / .npmignore，避免夹带依赖树',
    )
  }
  if (sec.highRiskDeps.length > 0) {
    flagged = true
    add('warn', '包含高危原生依赖', sec.highRiskDeps.join(', '), '评估编译/安全风险')
  }
  if (sec.mediumRiskDeps.length > 0) {
    flagged = true
    add('warn', '包含重型/原生预编译依赖', sec.mediumRiskDeps.join(', '), '确认目标平台可用性')
  }
  if (!flagged) {
    const wasmNote = sec.wasmFiles.length ? `（另含 ${sec.wasmFiles.length} 个 wasm 模块）` : ''
    add('ok', '离线安全与夹带体检', '风险等级 none' + wasmNote)
  }
}

export function checkPublish(
  dir,
  { pack = false, security = true, isExtractedTarball = false } = {},
) {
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
    return { dir, checks, errors, warnings, security: null }
  }

  checkMetadata(dir, pkg, add)
  const targets = collectEntryTargets(pkg)
  for (const [label, rel] of targets) {
    if (String(rel).includes('*')) {
      const m = expandGlob(dir, rel)
      if (m.length) add('ok', label, rel + '（' + m.length + ' 个）')
      else add('error', label + ' 通配无匹配文件', rel, '检查 glob 路径 / 先 build')
    } else if (existsSync(join(dir, rel))) add('ok', label, rel)
    else add('error', label + ' 目标不存在', rel, '检查路径 / 先 build')
  }
  checkBinContracts(dir, pkg, add)
  checkFilesAndBundle(dir, pkg, add)

  const packedPaths = pack ? runPackDryRun(dir, pkg, targets, add) : null
  let secReport = null
  if (security) {
    secReport = inspectPackageSecurity(dir, { isExtractedTarball, packedPaths })
    recordSecurityChecks(secReport, add)
  }

  return { dir, checks, errors, warnings, security: secReport }
}
