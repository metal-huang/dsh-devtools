// Dev Verify 规划层（纯只读静态分析）：
// 严格区分软件状态隔离（DSH_HOME/端口/profile）与 OS 安全沙盒；
// 明确区分 V0 静态检查（零执行）与 V1/V2/V3 动态阶段（会执行目标工程代码）。

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { compareVer } from 'dsh-plugin-compat'
import { resolveExistingDshCli } from '../async-proc.mjs'
import { inspectPluginManifest, resolveTargetDir } from '../tools.mjs'

export const VERIFY_STATUSES = Object.freeze([
  'passed',
  'partial',
  'failed',
  'warning',
  'skipped',
  'unsupported',
  'unknown',
  'cancelled',
  'timed_out',
])

export const VERIFY_STAGES = Object.freeze(['static', 'unit', 'load', 'e2e'])

export const ISOLATION_BOUNDARY_NOTE =
  'Software state isolation (temporary DSH_HOME, profile, and loopback ports) protects your live ~/.dsh profile, ' +
  'but is NOT an OS security sandbox. Dynamic stages (--unit, --load, --e2e) execute target repository code with your OS user privileges.'

function parseDshVersion(ver) {
  const clean = String(ver || '').trim()
  const [core, preText] = clean.split('-', 2)
  const nums = core.split('.')
  if (nums.length !== 3 || nums.some((n) => !/^\d+$/.test(n))) return null
  return {
    major: +nums[0],
    minor: +nums[1],
    patch: +nums[2],
    pre: preText ? preText.split('.') : [],
  }
}

/**
 * 统一规范化 publish-check 在本地开发/验证中的发布就绪态：
 * `private: true` 降级为 warning（不阻断本地开发验证），其他错误保持 failed。
 */
export function summarizeReleaseReadiness(publish) {
  const allErrors = publish.errors || []
  const blocking = allErrors.filter((e) => e !== 'private')
  const isPrivateOnly = allErrors.length > 0 && blocking.length === 0
  const status =
    blocking.length > 0
      ? 'failed'
      : isPrivateOnly || publish.warningCount > 0
        ? 'warning'
        : 'passed'
  const warnings = isPrivateOnly
    ? ['private: true (development mode; publishing remains disabled)', ...(publish.warnings || [])]
    : publish.warnings
  return {
    blockingCount: blocking.length,
    summary: {
      status,
      privateRepo: isPrivateOnly || allErrors.includes('private'),
      errorCount: blocking.length,
      warningCount: publish.warningCount + (isPrivateOnly ? 1 : 0),
      errors: blocking,
      warnings,
    },
  }
}

const WILD_TOKENS = new Set(['*', 'x', 'X'])

function parseNumericOrWild(part) {
  if (part === undefined || WILD_TOKENS.has(part)) return { ok: true, value: null }
  return /^\d+$/.test(part) ? { ok: true, value: +part } : { ok: false, value: null }
}

function parseRangeVerToken(raw) {
  const clean = String(raw || '')
    .trim()
    .replace(/^v/i, '')
    .replace(/\+[0-9A-Za-z.-]+$/, '')
  const [core, preText] = clean.split('-', 2)
  const parts = core.split('.')
  if (parts.length < 1 || parts.length > 3) return null
  const parsed = [0, 1, 2].map((i) => parseNumericOrWild(parts[i]))
  if (parsed.some((p) => !p.ok)) return null
  const [major, minor, patch] = parsed.map((p) => p.value)
  if (
    (major === null && (minor !== null || patch !== null)) ||
    (minor === null && patch !== null)
  ) {
    return null
  }
  if (preText !== undefined && (patch === null || !/^[0-9A-Za-z.-]+$/.test(preText))) return null
  return { major, minor, patch, pre: preText ? preText.split('.') : [] }
}

function makeTuple(major, minor = 0, patch = 0, pre = []) {
  return { major, minor, patch, pre }
}

function expandCaretUpperBound(p) {
  if (p.major > 0) return makeTuple(p.major + 1, 0, 0, ['0'])
  if (p.minor === null) return makeTuple(1, 0, 0, ['0'])
  if (p.minor > 0) return makeTuple(0, p.minor + 1, 0, ['0'])
  if (p.patch === null) return makeTuple(0, 1, 0, ['0'])
  return makeTuple(0, 0, p.patch + 1, ['0'])
}

function expandTildeUpperBound(p) {
  return p.minor === null
    ? makeTuple(p.major + 1, 0, 0, ['0'])
    : makeTuple(p.major, p.minor + 1, 0, ['0'])
}

function expandEqualityComparator(p) {
  if (p.major === null) return [{ op: '>=', v: makeTuple(0) }]
  if (p.minor === null) {
    return [
      { op: '>=', v: makeTuple(p.major, 0, 0) },
      { op: '<', v: makeTuple(p.major + 1, 0, 0, ['0']) },
    ]
  }
  if (p.patch === null) {
    return [
      { op: '>=', v: makeTuple(p.major, p.minor, 0) },
      { op: '<', v: makeTuple(p.major, p.minor + 1, 0, ['0']) },
    ]
  }
  return [{ op: '=', v: makeTuple(p.major, p.minor, p.patch, p.pre) }]
}

function expandOrderedComparator(op, p) {
  if (p.major === null) return op.includes('=') ? [{ op: '>=', v: makeTuple(0) }] : null
  if (op === '>' && p.minor === null) return [{ op: '>=', v: makeTuple(p.major + 1, 0, 0) }]
  if (op === '>' && p.patch === null) return [{ op: '>=', v: makeTuple(p.major, p.minor + 1, 0) }]
  if (op === '<=' && p.minor === null) {
    return [{ op: '<', v: makeTuple(p.major + 1, 0, 0, ['0']) }]
  }
  if (op === '<=' && p.patch === null) {
    return [{ op: '<', v: makeTuple(p.major, p.minor + 1, 0, ['0']) }]
  }
  return [{ op, v: makeTuple(p.major, p.minor ?? 0, p.patch ?? 0, p.pre) }]
}

function expandRangeComparator(tok) {
  if (tok === '*' || tok === 'x' || tok === 'X') return [{ op: '>=', v: makeTuple(0) }]
  const m = /^(\^|~|>=|<=|>|<|=)?(.+)$/.exec(tok)
  if (!m) return null
  const op = m[1] || '='
  const p = parseRangeVerToken(m[2])
  if (!p) return null
  if (op === '=') return expandEqualityComparator(p)
  if (op === '^' || op === '~') {
    if (p.major === null) return [{ op: '>=', v: makeTuple(0) }]
    const low = makeTuple(p.major, p.minor ?? 0, p.patch ?? 0, p.pre)
    const hi = op === '^' ? expandCaretUpperBound(p) : expandTildeUpperBound(p)
    return [
      { op: '>=', v: low },
      { op: '<', v: hi },
    ]
  }
  return expandOrderedComparator(op, p)
}

function testOneComparator(cur, comp) {
  const c = compareVer(cur, comp.v)
  if (comp.op === '=') return c === 0
  if (comp.op === '>=') return c >= 0
  if (comp.op === '>') return c > 0
  if (comp.op === '<=') return c <= 0
  if (comp.op === '<') return c < 0
  return false
}

function parseRangeClauses(range) {
  const rawClauses = String(range || '')
    .split('||')
    .map((s) => s.trim())
    .filter(Boolean)
  if (rawClauses.length === 0) return null
  const clauses = []
  for (const clause of rawClauses) {
    const normalized = clause.replace(/(>=|<=|>|<|=|\^|~)\s+/g, '$1')
    const tokens = normalized.split(/\s+/).filter(Boolean)
    if (tokens.length === 0) return null
    const comps = []
    for (const tok of tokens) {
      const expanded = expandRangeComparator(tok)
      if (!expanded) return null
      comps.push(...expanded)
    }
    clauses.push(comps)
  }
  return clauses
}

function compareDeclaredRange(range, runtimeVersion) {
  const cur = parseDshVersion(runtimeVersion)
  const clauses = parseRangeClauses(range)
  if (!cur || !clauses) {
    return {
      status: 'unknown',
      enginesDsh: range,
      runtimeVersion,
      detail: `Cannot compare engines.dsh="${range}" against runtime "${runtimeVersion}" statically`,
    }
  }
  const ok = clauses.some((comps) => comps.every((c) => testOneComparator(cur, c)))
  return {
    status: ok ? 'passed' : 'failed',
    enginesDsh: range,
    runtimeVersion,
    detail: ok
      ? `Runtime dsh ${runtimeVersion} satisfies plugin engines.dsh "${range}"`
      : `Runtime dsh ${runtimeVersion} does not satisfy plugin engines.dsh "${range}"`,
  }
}

/**
 * 评估目标插件自身 `engines.dsh` 与检测到的 DSH 运行时版本的声明兼容性（区别于工具链自身兼容性）。
 */
export function evaluatePluginDeclaredCompat(pluginDir, runtimeVersion) {
  let pkg = null
  try {
    pkg = JSON.parse(readFileSync(join(pluginDir, 'package.json'), 'utf8'))
  } catch {
    return {
      status: 'failed',
      enginesDsh: null,
      runtimeVersion: runtimeVersion || null,
      detail: 'Cannot read target package.json',
    }
  }
  const range = typeof pkg?.engines?.dsh === 'string' ? pkg.engines.dsh.trim() : null
  if (!range) {
    return {
      status: 'warning',
      enginesDsh: null,
      runtimeVersion: runtimeVersion || null,
      detail: 'Plugin does not declare engines.dsh in package.json',
    }
  }
  if (!runtimeVersion) {
    return {
      status: 'unknown',
      enginesDsh: range,
      runtimeVersion: null,
      detail: `Declared engines.dsh="${range}", but local DSH runtime version could not be detected`,
    }
  }
  return compareDeclaredRange(range, runtimeVersion)
}

export function discoverUnitTestFiles(targetDir) {
  const testDir = join(targetDir, 'test')
  if (!existsSync(testDir)) return []
  const files = []
  const stack = ['']
  while (stack.length > 0) {
    const rel = stack.pop()
    const abs = rel ? join(testDir, rel) : testDir
    let ents = []
    try {
      ents = readdirSync(abs, { withFileTypes: true })
    } catch {
      continue
    }
    for (const ent of ents) {
      const childRel = rel ? `${rel}/${ent.name}` : ent.name
      if (ent.isDirectory()) {
        if (ent.name !== 'node_modules' && !ent.name.startsWith('.')) stack.push(childRel)
      } else if (ent.isFile() && /\.test\.(?:m?js|cjs)$/.test(ent.name)) {
        files.push(`test/${childRel}`)
      }
    }
  }
  return files.sort()
}

export function canResolvePackageFrom(targetDir, pkgName) {
  try {
    const req = createRequire(join(targetDir, 'package.json'))
    req.resolve(pkgName)
    return { resolvable: true, source: 'target-workspace' }
  } catch {}
  try {
    const selfReq = createRequire(import.meta.url)
    selfReq.resolve(pkgName)
    return { resolvable: true, source: 'toolchain-env' }
  } catch {}
  return { resolvable: false, source: 'missing' }
}

function findPackageRootForEntry(entryPath, expectedName) {
  let cursor = dirname(resolve(entryPath))
  for (let i = 0; i < 6; i += 1) {
    const pkgPath = join(cursor, 'package.json')
    if (existsSync(pkgPath)) {
      try {
        const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
        if (pkg?.name === expectedName) return { pkgDir: cursor, pkg }
      } catch {}
    }
    const parent = dirname(cursor)
    if (parent === cursor) break
    cursor = parent
  }
  return null
}

/**
 * 统一解析 dsh-plugin-e2e CLI 入口：仅依赖已公开的包根入口（不要求导出 ./package.json），
 * 规划层（planVerification）与执行层（runE2eStage）共用此唯一真源。
 */
export function resolveE2eCliBin(targetDir) {
  const attempts = [
    { source: 'target-workspace', req: () => createRequire(join(targetDir, 'package.json')) },
    { source: 'toolchain-env', req: () => createRequire(import.meta.url) },
  ]
  for (const attempt of attempts) {
    try {
      const entry = attempt.req().resolve('dsh-plugin-e2e')
      const found = findPackageRootForEntry(entry, 'dsh-plugin-e2e')
      if (!found) continue
      const relBin =
        typeof found.pkg.bin === 'string'
          ? found.pkg.bin
          : found.pkg.bin?.['dsh-plugin-e2e'] || 'bin/dsh-plugin-e2e.mjs'
      const binPath = resolve(found.pkgDir, relBin)
      if (existsSync(binPath)) {
        return { resolvable: true, binPath, source: attempt.source }
      }
    } catch {}
  }
  return { resolvable: false, binPath: null, source: 'missing' }
}

export function findE2eConfigFile(targetDir) {
  for (const name of ['dsh-e2e.config.mjs', 'e2e.config.mjs']) {
    if (existsSync(join(targetDir, name))) return name
  }
  return null
}

function describeLoadStageReason(manifest, isolatedEnv, cliInfo) {
  if (manifest.issues.length > 0) {
    return `Manifest has ${manifest.issues.length} structural issue(s) to fix before load probe`
  }
  if (isolatedEnv.resolvable && cliInfo.found) {
    return 'In-worker Host activation probe + isolated DSH runtime dump-config check ready'
  }
  return 'In-worker Host activation probe ready (full isolated DSH runtime check requires dsh CLI + dsh-isolated-env)'
}

function buildVerifyStagePlans({
  requested,
  hasPackageJson,
  manifest,
  unitTestFiles,
  isolatedEnv,
  e2ePkg,
  e2eConfig,
  cliInfo,
}) {
  return {
    static: {
      stage: 'static',
      level: 'V0',
      requested: requested.includes('static'),
      executesTargetCode: false,
      ready: hasPackageJson,
      reason: hasPackageJson
        ? 'Manifest, declared compat, publish-check, and preflight can run statically'
        : 'Missing package.json in target directory',
    },
    unit: {
      stage: 'unit',
      level: 'V1',
      requested: requested.includes('unit'),
      executesTargetCode: true,
      ready: unitTestFiles.length > 0,
      testFileCount: unitTestFiles.length,
      testFiles: unitTestFiles,
      reason:
        unitTestFiles.length > 0
          ? `${unitTestFiles.length} node:test file(s) ready under test/`
          : 'No test/*.test.mjs or test/*.test.js files found',
    },
    load: {
      stage: 'load',
      level: 'V2',
      requested: requested.includes('load'),
      executesTargetCode: true,
      ready: Boolean(hasPackageJson && manifest.issues.length === 0),
      isolatedEnvAvailable: isolatedEnv.resolvable,
      isolatedEnvSource: isolatedEnv.source,
      dshCliAvailable: cliInfo.found,
      dshCli: cliInfo.cli,
      reason: describeLoadStageReason(manifest, isolatedEnv, cliInfo),
    },
    e2e: {
      stage: 'e2e',
      level: 'V3',
      requested: requested.includes('e2e'),
      executesTargetCode: true,
      ready: Boolean(e2eConfig && e2ePkg.resolvable),
      e2eConfig,
      e2ePackageAvailable: e2ePkg.resolvable,
      reason:
        e2eConfig && e2ePkg.resolvable
          ? `Ready to run ${e2eConfig} via dsh-plugin-e2e`
          : 'Requires both dsh-e2e.config.mjs (or e2e.config.mjs) and dsh-plugin-e2e (run `init --profile e2e`)',
    },
  }
}

function collectVerifyWarnings(manifest, isolatedEnv, cliInfo) {
  const warnings = []
  if (manifest.issues.length > 0) {
    warnings.push(`Manifest has ${manifest.issues.length} structural issue(s)`)
  }
  if (!isolatedEnv.resolvable) {
    warnings.push(
      'dsh-isolated-env not installed in workspace; run `init --profile minimal` + `pnpm install` for full DSH runtime isolation',
    )
  }
  if (!cliInfo.found) {
    warnings.push('dsh CLI not found on PATH; runtime DSH boot probe will report unsupported')
  }
  return warnings
}

/**
 * 纯只读验证规划：检查目标目录结构、单测、dsh-isolated-env、DSH CLI 与 E2E 就绪度（绝不执行目标代码）。
 */
export function planVerification({ dir, baseCwd = null, stages = ['static'], dshCli = null } = {}) {
  const resolvedDir = resolveTargetDir(dir, { field: 'dir', baseCwd, allowDefault: true })
  const requested = Array.isArray(stages) && stages.length > 0 ? stages : ['static']
  for (const s of requested) {
    if (!VERIFY_STAGES.includes(s)) {
      throw new Error(
        `Unsupported verify stage ${JSON.stringify(s)} (expected: ${VERIFY_STAGES.join(', ')})`,
      )
    }
  }

  const hasPackageJson = existsSync(join(resolvedDir, 'package.json'))
  const manifest = inspectPluginManifest(resolvedDir)
  const unitTestFiles = discoverUnitTestFiles(resolvedDir)
  const isolatedEnv = canResolvePackageFrom(resolvedDir, 'dsh-isolated-env')
  const e2ePkg = resolveE2eCliBin(resolvedDir)
  const e2eConfig = findE2eConfigFile(resolvedDir)
  const cliInfo = resolveExistingDshCli(dshCli)
  const stagePlans = buildVerifyStagePlans({
    requested,
    hasPackageJson,
    manifest,
    unitTestFiles,
    isolatedEnv,
    e2ePkg,
    e2eConfig,
    cliInfo,
  })

  return {
    ok: hasPackageJson,
    resolvedDir,
    pluginName: manifest.name,
    pluginVersion: manifest.version,
    requestedStages: requested,
    executesTargetCode: requested.some((s) => s !== 'static'),
    isolationBoundaryNote: ISOLATION_BOUNDARY_NOTE,
    stages: stagePlans,
    warnings: collectVerifyWarnings(manifest, isolatedEnv, cliInfo),
    recommendedCommands: {
      static: `npx dsh-plugin-toolchain verify --dir ${JSON.stringify(resolvedDir)}`,
      unitAndLoad: `npx dsh-plugin-toolchain verify --dir ${JSON.stringify(resolvedDir)} --unit --load`,
      e2e: `npx dsh-plugin-toolchain verify --dir ${JSON.stringify(resolvedDir)} --e2e`,
    },
  }
}
