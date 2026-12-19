// `create` 工程规划与落盘：合并 dsh-plugin-scaffold-kit 三模板与 bootstrap 分档依赖，
// 统一使用 dsh-e2e.config.mjs，彻底消除双配置与多包命令断层。

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import {
  DEFAULT_SLOT,
  DEFAULT_TEMPLATE,
  SCAFFOLD_TEMPLATES,
  renderTemplate,
} from 'dsh-plugin-scaffold-kit'
import { BOOTSTRAP_PROFILES, getTierPackageSpec } from '../bootstrap.mjs'
import { resolveTargetDir } from '../tools.mjs'
import {
  applyProjectPlan,
  assertValidProfile,
  buildFileChange,
  checkDestPackageConflict,
  toPublicProjectPlan,
  validatePackageName,
} from './plan.mjs'

export { DEFAULT_SLOT, DEFAULT_TEMPLATE, SCAFFOLD_TEMPLATES }

function mergePackageJsonWithTier(rawPkgJson, profile) {
  const pkg = JSON.parse(rawPkgJson)
  const tierSpec = getTierPackageSpec(profile)
  const scripts = {
    ...(pkg.scripts || {}),
    ...tierSpec.scripts,
  }
  const devDependencies = {
    ...(pkg.devDependencies || {}),
    ...tierSpec.devDependencies,
  }
  const sortedScripts = Object.fromEntries(
    Object.keys(scripts)
      .sort()
      .map((k) => [k, scripts[k]]),
  )
  const sortedDevDeps = Object.fromEntries(
    Object.keys(devDependencies)
      .sort()
      .map((k) => [k, devDependencies[k]]),
  )
  const next = { ...pkg, scripts: sortedScripts, devDependencies: sortedDevDeps }
  return {
    content: JSON.stringify(next, null, 2) + '\n',
    dependencies: Object.entries(sortedDevDeps).map(([name, version]) => ({
      name,
      version,
      section: 'devDependencies',
      operation: 'add',
    })),
  }
}

function collectCreateFilesAndConflicts(targetDir, mergedFiles, force) {
  const conflicts = checkDestPackageConflict(
    targetDir,
    force,
    'Target directory already contains package.json (use `init` for existing repos or pass --force)',
  )
  const writes = []
  const files = []

  for (const [relPath, content] of Object.entries(mergedFiles)) {
    const exists = existsSync(join(targetDir, relPath))
    if (exists && !force && relPath !== 'package.json') {
      conflicts.push({ path: relPath, reason: 'File already exists at destination' })
    }
    const operation = exists && force ? 'merge' : 'create'
    writes.push({ path: relPath, operation, content })
    files.push(buildFileChange({ path: relPath, operation, content }))
  }

  return { conflicts, writes, files }
}

/**
 * 纯只读规划 `dsh-plugin-toolchain create`（零磁盘写入）。
 */
export function planCreate({
  dir,
  name,
  template = DEFAULT_TEMPLATE,
  id,
  slot = DEFAULT_SLOT,
  profile = 'minimal',
  force = false,
  baseCwd = null,
} = {}) {
  assertValidProfile(profile, BOOTSTRAP_PROFILES)
  const safeName = validatePackageName(name || '@local/my-dsh-plugin')
  const targetDir = resolveTargetDir(dir, { field: 'dir', baseCwd, allowDefault: true })
  const rendered = renderTemplate({
    template,
    name: safeName,
    id,
    slot,
    e2eConfigName: 'dsh-e2e.config.mjs',
    includeE2e: profile === 'e2e',
  })

  const pkgMerged = mergePackageJsonWithTier(rendered.files['package.json'], profile)
  const mergedFiles = { ...rendered.files, 'package.json': pkgMerged.content }
  const { conflicts, writes, files } = collectCreateFilesAndConflicts(targetDir, mergedFiles, force)

  const nextSteps = [
    `cd ${targetDir}`,
    'pnpm install',
    'pnpm test',
    ...(rendered.hasClient ? ['pnpm run build'] : []),
    'npx dsh-plugin-toolchain verify --dir . --unit --load',
    ...(profile === 'e2e' ? ['pnpm exec dsh-plugin-e2e install-browser', 'pnpm run test:e2e'] : []),
  ]

  const cmdParts = [
    `npx dsh-plugin-toolchain create ${rendered.name}`,
    `--dir ${JSON.stringify(targetDir)}`,
    `--template ${rendered.template}`,
    ...(id ? [`--id ${rendered.bundleId}`] : []),
    ...(rendered.hasClient && rendered.slot && rendered.slot !== DEFAULT_SLOT
      ? [`--slot ${rendered.slot}`]
      : []),
    `--profile ${profile}`,
  ]

  return {
    ok: conflicts.length === 0,
    kind: 'create',
    target: targetDir,
    source: null,
    packageName: rendered.name,
    bundleId: rendered.bundleId,
    template: rendered.template,
    slot: rendered.slot,
    hasClient: rendered.hasClient,
    profile,
    files,
    dependencies: pkgMerged.dependencies,
    warnings: [
      {
        code: 'private-by-default',
        detail:
          'Generated package.json sets "private": true; confirm license, author, and repository before publishing.',
      },
    ],
    conflicts,
    unresolvedReferences: [],
    nextSteps,
    recommendedCommand: cmdParts.join(' '),
    _writes: writes,
  }
}

export function applyCreate(options = {}) {
  const plan = planCreate(options)
  if (options.dryRun) return toPublicProjectPlan({ ...plan, dryRun: true, applied: false })
  return applyProjectPlan(plan, { dryRun: false, force: Boolean(options.force) })
}
