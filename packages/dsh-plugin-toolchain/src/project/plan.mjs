// 统一工程变更计划（ProjectPlan）与受控落盘器：create / init / graduate 三条路径共享。
// 约束：纯静态规划零副作用；落盘时严格防路径逃逸、拒绝静默覆盖已有文件、绝不修改原原型与真实 profile。

import { createHash } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs'
import { dirname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path'

export const PACKAGE_NAME_RE = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/

export function sha256Text(content) {
  return createHash('sha256')
    .update(String(content ?? ''), 'utf8')
    .digest('hex')
}

export function validatePackageName(name) {
  if (typeof name !== 'string' || !name.trim()) {
    throw new Error('Package name must be a non-empty string')
  }
  const trimmed = name.trim()
  if (trimmed.length > 214 || !PACKAGE_NAME_RE.test(trimmed)) {
    throw new Error(
      `Invalid npm package name ${JSON.stringify(trimmed)} (expected lowercase npm name like "my-dsh-plugin" or "@scope/my-dsh-plugin")`,
    )
  }
  return trimmed
}

export function assertValidProfile(profile, allowedProfiles) {
  if (!allowedProfiles.includes(profile)) {
    throw new Error(
      `Invalid profile ${JSON.stringify(profile)} (expected: ${allowedProfiles.join(', ')})`,
    )
  }
}

export function checkDestPackageConflict(destRoot, force, reason) {
  if (!force && existsSync(join(destRoot, 'package.json'))) {
    return [{ path: 'package.json', reason }]
  }
  return []
}

/** 校验相对路径安全：禁止绝对路径、.. 逃逸、空字节与反斜杠混淆。 */
export function assertSafeRelativePath(relPath) {
  if (typeof relPath !== 'string' || !relPath.trim() || relPath.includes('\0')) {
    throw new Error(`Invalid relative file path: ${JSON.stringify(relPath)}`)
  }
  const norm = relPath.replace(/\\/g, '/').replace(/^\.\//, '')
  if (isAbsolute(norm) || /^[a-zA-Z]:/.test(norm)) {
    throw new Error(`Path must be relative: ${relPath}`)
  }
  const parts = norm.split('/')
  if (parts.some((p) => p === '' || p === '.' || p === '..')) {
    throw new Error(`Unsafe relative path segment in: ${relPath}`)
  }
  return norm
}

/** 校验目标文件路径解析后仍严格位于 targetRoot 内（防符号链接/junction 逃逸）。 */
export function assertInsideRoot(rootDir, targetPath) {
  const absRoot = resolve(rootDir)
  const absTarget = resolve(targetPath)
  const rel = relative(absRoot, absTarget)
  if (rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error(`Path escapes target root: ${targetPath}`)
  }
  if (existsSync(absRoot)) {
    const realRoot = realpathSync(absRoot)
    // Check existing ancestor to ensure no symlink/junction escapes root.
    let probe = absTarget
    while (!existsSync(probe) && probe !== dirname(probe)) {
      probe = dirname(probe)
    }
    if (existsSync(probe)) {
      const realProbe = realpathSync(probe)
      const realRel = relative(realRoot, realProbe)
      if (realRel.startsWith('..') || isAbsolute(realRel)) {
        throw new Error(`Symlink/junction path escapes target root: ${targetPath}`)
      }
    }
  }
  return absTarget
}

export function isSymlinkOrReparse(filePath) {
  try {
    return lstatSync(filePath).isSymbolicLink()
  } catch {
    return false
  }
}

export function buildFileChange({ path, operation, content, note = null }) {
  const safePath = assertSafeRelativePath(path)
  const bytes = content !== undefined ? Buffer.byteLength(content, 'utf8') : 0
  return {
    path: safePath,
    operation,
    bytes,
    ...(content !== undefined ? { sha256: sha256Text(content) } : {}),
    ...(note ? { note } : {}),
  }
}

/** 剥离内部待写内容，产出可安全返回给 CLI JSON / Agent Tool / UI 的只读计划对象。 */
export function toPublicProjectPlan(plan) {
  const copy = { ...plan }
  delete copy._writes
  return copy
}

function applyOnePlanWrite(root, item, force) {
  const safeRel = assertSafeRelativePath(item.path)
  const dest = assertInsideRoot(root, join(root, normalize(safeRel.split('/').join(sep))))
  if (item.operation === 'preserve') return { rel: safeRel, written: false }
  if (existsSync(dest) && !force) {
    return { rel: safeRel, written: false }
  }
  if (existsSync(dest) && isSymlinkOrReparse(dest)) {
    throw new Error(`Refusing to write through symbolic link: ${safeRel}`)
  }
  mkdirSync(dirname(dest), { recursive: true })
  if (item.encoding === 'buffer' && Buffer.isBuffer(item.content)) {
    writeFileSync(dest, item.content)
  } else {
    writeFileSync(dest, String(item.content ?? ''), 'utf8')
  }
  return { rel: safeRel, written: true }
}

function assertExecutablePlan(plan, force) {
  const hasWrites = Array.isArray(plan?._writes)
  const expectedFiles = Array.isArray(plan?.files) ? plan.files.length : 0
  if (!hasWrites || (expectedFiles > 0 && plan._writes.length === 0)) {
    throw new Error(
      'applyProjectPlan requires an executable plan with internal _writes (do not pass a public plan from toPublicProjectPlan)',
    )
  }
  const conflicts = Array.isArray(plan.conflicts) ? plan.conflicts : []
  if (conflicts.length > 0 && !force) {
    const preview = conflicts
      .slice(0, 5)
      .map((c) => `${c.path}: ${c.reason}`)
      .join('; ')
    throw new Error(
      `Project plan has ${conflicts.length} conflict(s) (pass --force to overwrite): ${preview}`,
    )
  }
}

/**
 * 落盘执行 ExecutableProjectPlan：dryRun=true 不写任何字节；拒绝无 `_writes` 的公开只读计划，
 * 存在冲突且未 force 时在创建任何目标目录前直接拒绝。
 */
export function applyProjectPlan(plan, { dryRun = false, force = false } = {}) {
  const publicPlan = toPublicProjectPlan(plan)
  if (dryRun) {
    return { ...publicPlan, dryRun: true, applied: false, writtenFiles: [], preservedFiles: [] }
  }
  assertExecutablePlan(plan, force)

  const root = resolve(plan.target)
  mkdirSync(root, { recursive: true })
  const writtenFiles = []
  const preservedFiles = []

  for (const item of plan._writes) {
    const res = applyOnePlanWrite(root, item, force)
    if (res.written) writtenFiles.push(res.rel)
    else preservedFiles.push(res.rel)
  }

  const verifiedCount = writtenFiles.filter((rel) => existsSync(join(root, rel))).length
  return {
    ...publicPlan,
    dryRun: false,
    applied: true,
    writtenFiles,
    preservedFiles,
    verifiedCount,
  }
}

export function readFileTextSafe(filePath) {
  try {
    return readFileSync(filePath, 'utf8')
  } catch {
    return null
  }
}
