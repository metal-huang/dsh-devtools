// `graduate` 创造模式原型毕业器：将工作区 `.dsh-created-plugins/<id>` 中的官方原型无损导出为独立工程。
// 严格原则：
// 1. 只读取授权工作区的 `.dsh-created-plugins/`，绝不反向读写真实 profile 目录；
// 2. 绝不原地修改原原型，绝不修改当前 DSH profile；
// 3. 结构化迁移 package.json / cordis.patch.yml / __ModuleLoader__.load id，严禁盲目全局字符串替换；
// 4. 其余文件出现旧包名/旧 rowId 命中时，以 unresolvedReferences 精确列出文件与行号交人工确认；
// 5. 默认保持 private: true，绝不未经确认替作者选择 MIT 许可证。

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { extname, join, resolve } from 'node:path'
import { normalizeBundleId } from 'dsh-plugin-scaffold-kit'
import {
  BOOTSTRAP_PROFILES,
  getTierPackageSpec,
  mergeKeyMap,
  renderMinimalE2eConfig,
  renderMinimalE2eSpec,
} from '../bootstrap.mjs'
import { resolveTargetDir } from '../tools.mjs'
import {
  applyProjectPlan,
  assertValidProfile,
  buildFileChange,
  isSymlinkOrReparse,
  readFileTextSafe,
  toPublicProjectPlan,
  validatePackageName,
} from './plan.mjs'

export const CREATED_PLUGINS_DIR = '.dsh-created-plugins'

const EXCLUDED_DIRS = new Set([
  'node_modules',
  '.git',
  '.tmp',
  '.cache',
  '.DS_Store',
  'dist-cache',
  '__pycache__',
])

const EXCLUDED_FILE_RE = /^(?:\.env(?:\..+)?|.*\.pem|.*\.key|.*\.p12|.*\.pfx|npm-debug\.log.*)$/i
const TEXT_EXTS = new Set([
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.tsx',
  '.jsx',
  '.json',
  '.yml',
  '.yaml',
  '.md',
  '.css',
  '.html',
  '.svg',
  '.txt',
])

function readJsonOrNull(filePath) {
  const raw = readFileTextSafe(filePath)
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

function evaluatePrototypeCompleteness({
  hasClientDeclared,
  hasIndex,
  hasClientBuilt,
  hasClientSrc,
  hasBuildScript,
}) {
  if (!hasClientDeclared && !hasClientBuilt) {
    return { sourceComplete: Boolean(hasIndex), buildReproducible: true }
  }
  if (hasClientSrc) {
    return { sourceComplete: true, buildReproducible: Boolean(hasBuildScript) }
  }
  if (hasClientBuilt) {
    return { sourceComplete: false, buildReproducible: false }
  }
  return { sourceComplete: 'unknown', buildReproducible: 'unknown' }
}

function hasAnyExisting(dir, relPaths) {
  return relPaths.some((parts) => existsSync(join(dir, ...parts)))
}

function inspectPrototypeDir(protoDir, id) {
  const pkg = readJsonOrNull(join(protoDir, 'package.json'))
  const hasPatch = existsSync(join(protoDir, 'cordis.patch.yml'))
  const hasIndex = hasAnyExisting(protoDir, [['index.js'], ['index.mjs']])
  const hasClientBuilt = existsSync(join(protoDir, 'client.js'))
  const hasClientSrc = hasAnyExisting(protoDir, [
    ['src', 'client.js'],
    ['src', 'client.jsx'],
    ['src', 'client.tsx'],
  ])
  const hasBuildScript = Boolean(pkg?.scripts?.build) || existsSync(join(protoDir, 'build.mjs'))
  const hasClientDeclared = Boolean(pkg?.dsh?.client)
  const { sourceComplete, buildReproducible } = evaluatePrototypeCompleteness({
    hasClientDeclared,
    hasIndex,
    hasClientBuilt,
    hasClientSrc,
    hasBuildScript,
  })
  const packageName = typeof pkg?.name === 'string' ? pkg.name : null

  return {
    id,
    dir: protoDir,
    valid: Boolean(pkg && hasPatch),
    packageName,
    version: typeof pkg?.version === 'string' ? pkg.version : null,
    description: typeof pkg?.description === 'string' ? pkg.description : null,
    isReservedLocalName: Boolean(packageName?.startsWith('@dsh-local/')),
    hasPatch,
    hasHostEntry: hasIndex,
    hasClientEntry: hasClientDeclared || hasClientBuilt,
    sourceComplete,
    buildReproducible,
  }
}

/**
 * 列出授权工作区 `.dsh-created-plugins/` 下的直接子目录原型（纯只读）。
 */
export function listCreatedPrototypes({ workspaceDir, baseCwd = null } = {}) {
  const ws = resolveTargetDir(workspaceDir, { field: 'workspaceDir', baseCwd, allowDefault: true })
  const root = join(ws, CREATED_PLUGINS_DIR)
  if (!existsSync(root)) {
    return { workspaceDir: ws, prototypesRoot: root, exists: false, prototypes: [] }
  }
  const prototypes = []
  for (const ent of readdirSync(root, { withFileTypes: true })) {
    if (!ent.isDirectory()) continue
    const full = join(root, ent.name)
    if (isSymlinkOrReparse(full)) continue
    prototypes.push(inspectPrototypeDir(full, ent.name))
  }
  prototypes.sort((a, b) => a.id.localeCompare(b.id))
  return { workspaceDir: ws, prototypesRoot: root, exists: true, prototypes }
}

function collectSourceFiles(rootDir, relPrefix = '') {
  const collected = []
  for (const ent of readdirSync(join(rootDir, relPrefix), { withFileTypes: true })) {
    if (EXCLUDED_DIRS.has(ent.name)) continue
    const rel = relPrefix ? `${relPrefix}/${ent.name}` : ent.name
    const abs = join(rootDir, rel)
    if (isSymlinkOrReparse(abs)) continue
    if (ent.isDirectory()) {
      collected.push(...collectSourceFiles(rootDir, rel))
    } else if (ent.isFile() && !EXCLUDED_FILE_RE.test(ent.name)) {
      collected.push({ rel, abs, size: statSync(abs).size })
    }
  }
  return collected
}

function rewritePatchRowId(line, { oldPkgName, newBundleId, rowIdMap }) {
  const idMatch = line.match(/^(\s*-?\s*id:\s*)(['"]?)([^\s'"#]+)\2(\s*(?:#.*)?)$/)
  if (!idMatch) return null
  const [, head, quote, oldId, tail] = idMatch
  const oldPrefix = oldPkgName ? `${oldPkgName}:` : null
  let nextId = oldId
  if (oldPrefix && oldId.startsWith(oldPrefix)) {
    nextId = `${newBundleId}:${oldId.slice(oldPrefix.length)}`
  } else if (oldPkgName && oldId === oldPkgName) {
    nextId = newBundleId
  }
  if (nextId !== oldId) rowIdMap[oldId] = nextId
  return `${head}${quote}${nextId}${quote}${tail}`
}

function rewritePatchRowName(line, { oldPkgName, newPkgName }) {
  if (!oldPkgName) return line
  const nameMatch = line.match(/^(\s*-?\s*name:\s*)(['"]?)([^\s'"#]+)\2(\s*(?:#.*)?)$/)
  if (!nameMatch) return line
  const [, head, quote, oldMod, tail] = nameMatch
  const q = quote || "'"
  if (oldMod === oldPkgName) return `${head}${q}${newPkgName}${q}${tail}`
  if (oldMod.startsWith(`${oldPkgName}/`)) {
    return `${head}${q}${newPkgName}${oldMod.slice(oldPkgName.length)}${q}${tail}`
  }
  return line
}

function rewritePatchRowField(line, ctx) {
  const rewrittenId = rewritePatchRowId(line, ctx)
  return rewrittenId !== null ? rewrittenId : rewritePatchRowName(line, ctx)
}

function rewriteInsertBlockLine(line, indent, state, ctx) {
  const dashMatch = /^(\s*-\s+)/.exec(line)
  if (dashMatch) {
    if (state.rowDashIndent === null) {
      state.rowDashIndent = indent
      state.rowFieldIndent = dashMatch[1].length
    } else if (indent > state.rowDashIndent) {
      return line
    }
    return rewritePatchRowField(line, ctx)
  }
  if (state.rowFieldIndent === null && /^\s*(?:id|name):/.test(line)) {
    state.rowFieldIndent = indent
  }
  if (state.rowFieldIndent !== null && indent > state.rowFieldIndent) return line
  return rewritePatchRowField(line, ctx)
}

/**
 * 结构化迁移 cordis.patch.yml 顶层 `- insert:` 插件行身份（id / name）。
 * 仅在顶层操作缩进（topOpIndent）处切换 `- insert:` 块；嵌套在 `config:` 内的
 * 对象、列表与 `- insert:` 均原样保留，交由残余扫描器显式报告。
 */
function migrateCordisPatch(rawYaml, oldPkgName, newPkgName, newBundleId) {
  const rowIdMap = {}
  const lines = rawYaml.split(/\r?\n/)
  let topOpIndent = null
  let inInsert = false
  const state = { rowDashIndent: null, rowFieldIndent: null }
  const ctx = { oldPkgName, newPkgName, newBundleId, rowIdMap }
  const updatedLines = lines.map((line) => {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) return line
    const indent = line.length - line.trimStart().length
    if (topOpIndent === null && /^-\s+[A-Za-z0-9_-]+:/.test(trimmed)) {
      topOpIndent = indent
    }
    if (topOpIndent !== null && indent === topOpIndent && trimmed.startsWith('-')) {
      inInsert = /^-\s*insert:\s*(?:#.*)?$/.test(trimmed)
      state.rowDashIndent = null
      state.rowFieldIndent = null
      return line
    }
    return inInsert ? rewriteInsertBlockLine(line, indent, state, ctx) : line
  })
  return { content: updatedLines.join('\n'), rowIdMap }
}

function migrateModuleLoaderId(rawJs, oldPkgName, newPkgName) {
  if (!oldPkgName) return { content: rawJs, changed: false }
  const escaped = oldPkgName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(
    `(window\\.__ModuleLoader__\\.load\\s*\\(\\s*\\{[\\s\\S]{0,120}?id\\s*:\\s*)(['"])${escaped}\\2`,
  )
  if (!re.test(rawJs)) return { content: rawJs, changed: false }
  return {
    content: rawJs.replace(re, `$1$2${newPkgName}$2`),
    changed: true,
  }
}

function scanUnresolvedReferences(relPath, text, needles) {
  const hits = []
  const lines = text.split(/\r?\n/)
  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx]
    for (const needle of needles) {
      if (needle && line.includes(needle)) {
        hits.push({
          file: relPath,
          line: idx + 1,
          token: needle,
          snippet: line.trim().slice(0, 140),
        })
        break
      }
    }
  }
  return hits
}

function buildGraduatedPackageJson(
  oldPkg,
  newName,
  profile,
  { e2eConfigName, force = false } = {},
) {
  const tierSpec = getTierPackageSpec(profile, { e2eConfigName })
  const scriptMerge = mergeKeyMap(oldPkg.scripts, null, tierSpec.scripts, { force })
  const devDepMerge = mergeKeyMap(
    oldPkg.devDependencies,
    oldPkg.dependencies,
    tierSpec.devDependencies,
    { force },
  )
  const next = {
    ...oldPkg,
    name: newName,
    private: true,
    scripts: scriptMerge.merged,
    devDependencies: devDepMerge.merged,
  }
  const dependencies = [
    ...Object.entries(devDepMerge.added).map(([name, version]) => ({
      name,
      version,
      section: 'devDependencies',
      operation: 'add',
    })),
    ...Object.entries(devDepMerge.skipped).map(([name, version]) => ({
      name,
      version,
      section: 'devDependencies',
      operation: 'preserve',
    })),
  ]
  return {
    content: JSON.stringify(next, null, 2) + '\n',
    dependencies,
    preservedScripts: scriptMerge.skipped,
    preservedDevDependencies: devDepMerge.skipped,
  }
}

function buildGraduateWarnings(oldPkg, protoInfo, unresolvedReferences) {
  const warnings = []
  if (!oldPkg.license) {
    warnings.push({
      code: 'license-requires-confirmation',
      detail: 'No license declared in prototype; choose a license explicitly before publishing.',
    })
  }
  if (!oldPkg.repository) {
    warnings.push({
      code: 'repository-missing',
      detail: 'Repository metadata is missing; required for npm OIDC / awesome-dsh-plugin.',
    })
  }
  if (!oldPkg.author) {
    warnings.push({
      code: 'author-missing',
      detail: 'Author field is missing; add author metadata before public release.',
    })
  }
  if (protoInfo.sourceComplete === false) {
    warnings.push({
      code: 'compiled-client-only',
      detail:
        'Prototype contains compiled client.js without editable src/client.js; existing client.js is preserved untouched.',
    })
  }
  if (unresolvedReferences.length > 0) {
    warnings.push({
      code: 'unresolved-identity-references',
      detail: `${unresolvedReferences.length} residual reference(s) to the old package/row identity require manual review.`,
    })
  }
  return warnings
}

function resolvePrototypeSource({ prototypeId, sourceDir, workspaceDir, baseCwd }) {
  if (sourceDir) {
    const abs = resolveTargetDir(sourceDir, { field: 'sourceDir', baseCwd, allowDefault: false })
    return { dir: abs, id: prototypeId || abs.split(/[\\/]/).pop(), explicitWorkspaceDir: null }
  }
  if (!prototypeId) {
    throw new Error('graduate requires either a prototype <id> or --source <dir>')
  }
  const hasExplicitWorkspace = typeof workspaceDir === 'string' && workspaceDir.trim().length > 0
  const ws = resolveTargetDir(workspaceDir, { field: 'workspaceDir', baseCwd, allowDefault: true })
  const safeId = String(prototypeId).trim()
  if (!safeId || safeId.includes('/') || safeId.includes('\\') || safeId.includes('..')) {
    throw new Error(`Invalid prototype id: ${JSON.stringify(prototypeId)}`)
  }
  const dir = resolve(join(ws, CREATED_PLUGINS_DIR, safeId))
  if (!existsSync(dir)) {
    throw new Error(
      `Prototype "${safeId}" not found under ${join(ws, CREATED_PLUGINS_DIR)} (run \`graduate --list\` to discover prototypes)`,
    )
  }
  return { dir, id: safeId, explicitWorkspaceDir: hasExplicitWorkspace ? ws : null }
}

function migratePrototypeFile(sf, { pkgBuilt, migratedPatch, oldPkgName, newPkgName, needles }) {
  const scanResidual = (text) =>
    needles.length > 0 ? scanUnresolvedReferences(sf.rel, text, needles) : []

  if (sf.rel === 'package.json') {
    return {
      write: { path: sf.rel, operation: 'merge', content: pkgBuilt.content },
      file: buildFileChange({ path: sf.rel, operation: 'merge', content: pkgBuilt.content }),
      unresolved: scanResidual(pkgBuilt.content),
    }
  }
  if (sf.rel === 'cordis.patch.yml' && migratedPatch) {
    return {
      write: { path: sf.rel, operation: 'merge', content: migratedPatch.content },
      file: buildFileChange({ path: sf.rel, operation: 'merge', content: migratedPatch.content }),
      unresolved: scanResidual(migratedPatch.content),
    }
  }
  const ext = extname(sf.rel).toLowerCase()
  if (!TEXT_EXTS.has(ext)) {
    const buf = readFileSync(sf.abs)
    return {
      write: { path: sf.rel, operation: 'create', encoding: 'buffer', content: buf },
      file: { path: sf.rel, operation: 'create', bytes: buf.length },
      unresolved: [],
    }
  }
  let text = readFileSync(sf.abs, 'utf8')
  let operation = 'create'
  if (sf.rel === 'client.js' || sf.rel === 'src/client.js') {
    const mod = migrateModuleLoaderId(text, oldPkgName, newPkgName)
    text = mod.content
    if (mod.changed) operation = 'merge'
  }
  return {
    write: { path: sf.rel, operation, content: text },
    file: buildFileChange({ path: sf.rel, operation, content: text }),
    unresolved: scanResidual(text),
  }
}

function appendGraduateCompanionFiles({
  existingRelSet,
  newPkgName,
  sourceId,
  oldPkgName,
  profile,
  writes,
  files,
}) {
  const addTextFile = (path, content) => {
    writes.push({ path, operation: 'create', content })
    files.push(buildFileChange({ path, operation: 'create', content }))
  }
  if (!existingRelSet.has('README.md')) {
    const readme = [
      `# ${newPkgName}`,
      '',
      `Graduated from DSH Create Mode prototype \`${sourceId}\` (\`${oldPkgName || 'unknown'}\`).`,
      '',
      '## Next Steps',
      '',
      '```bash',
      'pnpm install',
      'npx dsh-plugin-toolchain verify --dir . --unit --load',
      'npx dsh-plugin-publish-check check --dir . --pack',
      '```',
      '',
    ].join('\n')
    addTextFile('README.md', readme)
  }
  if (!existingRelSet.has('.gitignore')) {
    addTextFile('.gitignore', 'node_modules/\n.tmp/\n*.log\n')
  }
  if (profile !== 'e2e') return
  if (!existingRelSet.has('dsh-e2e.config.mjs') && !existingRelSet.has('e2e.config.mjs')) {
    addTextFile('dsh-e2e.config.mjs', renderMinimalE2eConfig())
  }
  if (!existingRelSet.has('e2e/smoke.spec.mjs')) {
    addTextFile('e2e/smoke.spec.mjs', renderMinimalE2eSpec())
  }
}

function prepareGraduateContext({
  prototypeId,
  sourceDir,
  workspaceDir,
  targetDir,
  name,
  profile,
  baseCwd,
}) {
  assertValidProfile(profile, BOOTSTRAP_PROFILES)
  const resolvedSource = resolvePrototypeSource({ prototypeId, sourceDir, workspaceDir, baseCwd })
  const protoInfo = inspectPrototypeDir(resolvedSource.dir, resolvedSource.id)
  const oldPkg = readJsonOrNull(join(resolvedSource.dir, 'package.json'))
  if (!oldPkg) {
    throw new Error(`Prototype at ${resolvedSource.dir} does not contain a valid package.json`)
  }
  const oldPkgName = typeof oldPkg.name === 'string' ? oldPkg.name : null
  const defaultNewName = normalizeBundleId(resolvedSource.id).toLowerCase()
  const newPkgName = validatePackageName(name || `dsh-${defaultNewName}`)
  const newBundleId = normalizeBundleId(newPkgName)
  const destRoot = resolveTargetDir(targetDir || `./${newBundleId}`, {
    field: 'dir',
    baseCwd,
    allowDefault: false,
  })
  if (resolve(destRoot) === resolve(resolvedSource.dir)) {
    throw new Error(
      'Graduation destination must be a new directory (never overwrite prototype in place)',
    )
  }
  return { resolvedSource, protoInfo, oldPkg, oldPkgName, newPkgName, newBundleId, destRoot }
}

function collectDestinationConflicts(destRoot, writes, force) {
  if (force) return []
  const conflicts = []
  for (const w of writes) {
    if (existsSync(join(destRoot, w.path))) {
      conflicts.push({
        path: w.path,
        reason:
          w.path === 'package.json'
            ? 'Destination already contains an existing package.json (choose a clean directory or pass --force)'
            : 'Destination file already exists (choose a clean directory or pass --force)',
      })
    }
  }
  return conflicts
}

function buildGraduateRecommendedCommand({
  sourceDir,
  resolvedSource,
  newPkgName,
  destRoot,
  profile,
}) {
  const parts = ['npx dsh-plugin-toolchain graduate']
  if (sourceDir) {
    parts.push(`--source ${JSON.stringify(resolvedSource.dir)}`)
  } else {
    parts.push(resolvedSource.id)
    if (resolvedSource.explicitWorkspaceDir) {
      parts.push(`--workspace ${JSON.stringify(resolvedSource.explicitWorkspaceDir)}`)
    }
  }
  parts.push(`--name ${newPkgName}`, `--dir ${JSON.stringify(destRoot)}`, `--profile ${profile}`)
  return parts.join(' ')
}

/**
 * 纯只读规划 `graduate`（零磁盘写入，不改原原型、不改真实 profile）。
 */
export function planGraduate({
  prototypeId,
  sourceDir,
  workspaceDir,
  targetDir,
  name,
  profile = 'minimal',
  force = false,
  baseCwd = null,
} = {}) {
  const { resolvedSource, protoInfo, oldPkg, oldPkgName, newPkgName, newBundleId, destRoot } =
    prepareGraduateContext({
      prototypeId,
      sourceDir,
      workspaceDir,
      targetDir,
      name,
      profile,
      baseCwd,
    })

  const sourceFiles = collectSourceFiles(resolvedSource.dir)
  const existingRelSet = new Set(sourceFiles.map((f) => f.rel))
  const e2eConfigName = existingRelSet.has('dsh-e2e.config.mjs')
    ? 'dsh-e2e.config.mjs'
    : existingRelSet.has('e2e.config.mjs')
      ? 'e2e.config.mjs'
      : 'dsh-e2e.config.mjs'
  const rawPatch = readFileTextSafe(join(resolvedSource.dir, 'cordis.patch.yml'))
  const migratedPatch =
    rawPatch !== null ? migrateCordisPatch(rawPatch, oldPkgName, newPkgName, newBundleId) : null
  const rowIdMap = migratedPatch ? migratedPatch.rowIdMap : {}
  const needles = [oldPkgName, ...Object.keys(rowIdMap)].filter(Boolean)
  const pkgBuilt = buildGraduatedPackageJson(oldPkg, newPkgName, profile, {
    e2eConfigName,
    force,
  })

  const writes = []
  const files = []
  const unresolvedReferences = []
  for (const sf of sourceFiles) {
    const res = migratePrototypeFile(sf, {
      pkgBuilt,
      migratedPatch,
      oldPkgName,
      newPkgName,
      needles,
    })
    writes.push(res.write)
    files.push(res.file)
    if (res.unresolved.length > 0) unresolvedReferences.push(...res.unresolved)
  }

  appendGraduateCompanionFiles({
    existingRelSet,
    newPkgName,
    sourceId: resolvedSource.id,
    oldPkgName,
    profile,
    writes,
    files,
  })

  const conflicts = collectDestinationConflicts(destRoot, writes, force)
  const warnings = buildGraduateWarnings(oldPkg, protoInfo, unresolvedReferences)
  return {
    ok: conflicts.length === 0,
    kind: 'graduate',
    source: resolvedSource.dir,
    prototypeId: resolvedSource.id,
    target: destRoot,
    oldPackageName: oldPkgName,
    packageName: newPkgName,
    bundleId: newBundleId,
    rowIdMap,
    profile,
    sourceComplete: protoInfo.sourceComplete,
    buildReproducible: protoInfo.buildReproducible,
    originalPrototypePreserved: true,
    liveProfileUnchanged: true,
    publishingDisabled: true,
    files,
    dependencies: pkgBuilt.dependencies,
    preservedScripts: pkgBuilt.preservedScripts,
    preservedDevDependencies: pkgBuilt.preservedDevDependencies,
    warnings,
    conflicts,
    unresolvedReferences,
    nextSteps: [
      `cd ${destRoot}`,
      'pnpm install',
      ...(unresolvedReferences.length > 0
        ? [`Review ${unresolvedReferences.length} unresolved identity reference(s) before release`]
        : []),
      'npx dsh-plugin-toolchain verify --dir . --unit --load',
      'npx dsh-plugin-publish-check check --dir . --pack',
    ],
    recommendedCommand: buildGraduateRecommendedCommand({
      sourceDir,
      resolvedSource,
      newPkgName,
      destRoot,
      profile,
    }),
    _writes: writes,
  }
}

export function applyGraduate(options = {}) {
  const plan = planGraduate(options)
  if (options.dryRun) return toPublicProjectPlan({ ...plan, dryRun: true, applied: false })
  return applyProjectPlan(plan, { dryRun: false, force: Boolean(options.force) })
}
