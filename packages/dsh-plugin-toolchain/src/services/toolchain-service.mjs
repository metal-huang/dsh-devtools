// 共享业务服务（ToolchainService）：CLI、Agent Tool 与 Client UI 共用同一套底层逻辑
//（遵循官方 references/user-actions.md "One operation, two callers"）。
// 安全边界：
// 1. 为 UI 维护不透明的 workspaceId / projectId 注册表，浏览器绝不直接传任意磁盘路径、profileDir 或 dshCli；
// 2. 所有静态检查零目标代码执行，报告显式标注 networkUsed / targetCodeExecuted / dependencyScanComplete；
// 3. 近期报告采用有界内存环形缓存（上限 20 条），不落盘、不泄露绝对路径。

import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { resolveExistingDshCli, runAsyncDsh } from '../async-proc.mjs'
import { planTierBootstrap } from '../bootstrap.mjs'
import { planCreate } from '../project/create.mjs'
import { CREATED_PLUGINS_DIR, listCreatedPrototypes, planGraduate } from '../project/graduate.mjs'
import { toPublicProjectPlan } from '../project/plan.mjs'
import { inspectPluginManifest, runAuditPackage, runPreflight, runPublishCheck } from '../tools.mjs'
import {
  evaluatePluginDeclaredCompat,
  planVerification,
  summarizeReleaseReadiness,
} from '../verify/plan.mjs'

const MAX_RECENT_REPORTS = 20

function makeOpaqueId(prefix, absPath) {
  const hash = createHash('sha256')
    .update(resolve(absPath).toLowerCase())
    .digest('hex')
    .slice(0, 10)
  return `${prefix}_${hash}`
}

function readPkgBasic(dir) {
  try {
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
    if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg)) return null
    return {
      name: typeof pkg.name === 'string' ? pkg.name : basename(dir),
      version: typeof pkg.version === 'string' ? pkg.version : null,
      isDshBundle: Boolean(pkg.dsh?.bundle?.patch),
    }
  } catch {
    return null
  }
}

function omitKeys(obj, keys) {
  const out = { ...obj }
  for (const k of keys) delete out[k]
  return out
}

function isDepsIncomplete(deps) {
  return Boolean(deps && (!deps.complete || deps.truncated || deps.errorCount > 0))
}

function hasNativeBinaries(report) {
  return (report.nativeBinaries?.length || 0) > 0 || (report.disguisedBinaries?.length || 0) > 0
}

function hasReviewFindings(report) {
  const findings = report.findings || []
  return findings.some(
    (f) => f.severity === 'high' || f.severity === 'critical' || f.severity === 'warn',
  )
}

function classifyAuditRisk(report) {
  if (!report) return 'error'
  const deps = report.transitiveInstallScripts
  if (isDepsIncomplete(deps)) return 'incomplete'
  if (hasNativeBinaries(report)) return 'native_code'
  if (hasReviewFindings(report) || !report.ok || (deps?.hitCount || 0) > 0) return 'review'
  return 'clean'
}

function resolveAuditPackageName(report) {
  if (typeof report?.packageName === 'string' && report.packageName.trim()) {
    return report.packageName.trim()
  }
  if (typeof report?.name === 'string' && report.name.trim()) return report.name.trim()
  return null
}

function resolveAuditSpec(report, pkgName) {
  return pkgName && report.version ? `${pkgName}@${report.version}` : report.target
}

function extractAuditMetrics(report) {
  const arrLen = (v) => (Array.isArray(v) ? v.length : 0)
  return {
    fileCount: Number(report.fileCount) || 0,
    unpackedBytes: Number(report.unpackedBytes) || 0,
    nativeBinaryCount: arrLen(report.nativeBinaries),
    disguisedBinaryCount: arrLen(report.disguisedBinaries),
    wasmCount: arrLen(report.wasmFiles),
    findingCount: arrLen(report.findings),
  }
}

function normalizeAuditEnvelope(report, { source }) {
  const deps = report.transitiveInstallScripts || null
  const dependencyScanComplete = deps ? !isDepsIncomplete(deps) : null
  const publish = report.publishCheck || {}
  const packageName = resolveAuditPackageName(report)
  return {
    ok: Boolean(report.ok),
    source,
    packageName,
    resolvedVersion: report.version || null,
    resolvedSpec: resolveAuditSpec(report, packageName),
    networkUsed: source === 'registry',
    targetCodeExecuted: false,
    dependencyScanComplete,
    risk: classifyAuditRisk(report),
    ...extractAuditMetrics(report),
    findings: (report.findings || []).slice(0, 40),
    publishErrors: publish.errors || [],
    publishWarnings: publish.warnings || [],
    transitiveInstallScripts: deps,
    summary: report.summary,
    auditedAt: new Date().toISOString(),
  }
}

function discoverProjectsUnderWorkspace(wsDir) {
  const projects = []
  const seen = new Set()
  const addCandidate = (dir, relLabel) => {
    const abs = resolve(dir)
    const key = abs.toLowerCase()
    if (seen.has(key)) return
    const info = readPkgBasic(abs)
    if (!info) return
    seen.add(key)
    projects.push({
      projectId: makeOpaqueId('proj', abs),
      workspaceId: makeOpaqueId('ws', wsDir),
      label: relLabel,
      name: info.name,
      version: info.version,
      isDshBundle: info.isDshBundle,
      _absDir: abs,
    })
  }

  addCandidate(wsDir, '.')
  const packagesDir = join(wsDir, 'packages')
  if (existsSync(packagesDir)) {
    try {
      for (const ent of readdirSync(packagesDir, { withFileTypes: true })) {
        if (!ent.isDirectory() || ent.name.startsWith('.')) continue
        addCandidate(join(packagesDir, ent.name), `packages/${ent.name}`)
      }
    } catch {}
  }
  return projects
}

function resolveTrustedInstalledBundleDir(profileDir, bundleName) {
  if (!profileDir || typeof bundleName !== 'string' || !bundleName.trim()) return null
  const clean = bundleName.trim()
  if (clean.includes('..') || clean.includes('\\') || clean.startsWith('/')) return null
  const parts = clean.split('/')
  if (parts.length > 2 || parts.some((p) => !p || p === '.' || p === '..')) return null
  const candidate = resolve(join(profileDir, 'node_modules', ...parts))
  const nmRoot = resolve(join(profileDir, 'node_modules'))
  if (!candidate.toLowerCase().startsWith(nmRoot.toLowerCase())) return null
  return existsSync(join(candidate, 'package.json')) ? candidate : null
}

function buildRelativeVerifyCommands(label) {
  const dirArg = label && label !== '.' ? label : '.'
  return {
    static: `npx dsh-plugin-toolchain verify --dir ${dirArg}`,
    unitAndLoad: `npx dsh-plugin-toolchain verify --dir ${dirArg} --unit --load`,
    e2e: `npx dsh-plugin-toolchain verify --dir ${dirArg} --e2e`,
  }
}

function redactNextStepsFolder(steps, folder) {
  return (steps || []).map((line) => (line.startsWith('cd ') ? `cd ./${folder}` : line))
}

function buildInspectProjectReport({ proj, runtimeVersion, dshCli }) {
  const dir = proj._absDir
  const manifest = inspectPluginManifest(dir)
  const declaredCompat = evaluatePluginDeclaredCompat(dir, runtimeVersion)
  const publish = runPublishCheck({ dir, pack: false })
  const preflight = runPreflight({ dir })
  const verifyPlan = planVerification({ dir, stages: ['static', 'unit', 'load'], dshCli })
  const release = summarizeReleaseReadiness(publish)
  const relCommands = buildRelativeVerifyCommands(proj.label)
  const ok =
    manifest.issues.length === 0 &&
    release.blockingCount === 0 &&
    preflight.ok &&
    declaredCompat.status !== 'failed'

  return {
    ok,
    projectId: proj.projectId,
    label: proj.label,
    name: manifest.name || proj.name,
    version: manifest.version || proj.version,
    targetCodeExecuted: false,
    checks: {
      structure: {
        status: manifest.issues.length === 0 ? 'passed' : 'failed',
        issues: manifest.issues,
        hasBundlePatch: Boolean(manifest.hasBundle && manifest.patchPath),
        hasClient: manifest.hasClient,
      },
      declaredCompat,
      releaseReadiness: release.summary,
      preflight: {
        status: preflight.checked ? (preflight.ok ? 'passed' : 'failed') : 'skipped',
        problemCount: preflight.problemCount,
        problems: preflight.problems,
      },
      verification: {
        status: 'skipped',
        unitTestCount: verifyPlan.stages.unit.testFileCount,
        loadReady: verifyPlan.stages.load.ready,
        recommendedCommand: relCommands.unitAndLoad,
      },
    },
    checkedAt: new Date().toISOString(),
  }
}

function sanitizeFolderName(raw, fallback) {
  return String(raw || fallback)
    .split('/')
    .pop()
    .replace(/[^a-zA-Z0-9._-]/g, '-')
}

function buildProjectPlanForRegistry(reg, params) {
  const { action, workspaceId, projectId, name, template, prototypeId, targetName } = params
  const profile = params.profile || 'minimal'
  if (action === 'create') {
    const ws = reg.wsById.get(workspaceId)
    if (!ws) throw new Error(`Unknown or unauthorized workspaceId: ${JSON.stringify(workspaceId)}`)
    const folder = sanitizeFolderName(targetName || name, 'my-dsh-plugin')
    const plan = toPublicProjectPlan(
      planCreate({
        dir: join(ws._absDir, folder),
        name: name || folder,
        template: template || 'host-tool',
        profile,
      }),
    )
    return {
      ...plan,
      target: `${ws.label}/${folder}`,
      nextSteps: redactNextStepsFolder(plan.nextSteps, folder),
      recommendedCommand: `npx dsh-plugin-toolchain create ${plan.packageName} --dir ./${folder} --template ${plan.template} --profile ${profile}`,
    }
  }
  if (action === 'graduate') {
    const ws = reg.wsById.get(workspaceId)
    if (!ws) throw new Error(`Unknown or unauthorized workspaceId: ${JSON.stringify(workspaceId)}`)
    const folder = sanitizeFolderName(targetName || name, `dsh-${prototypeId || 'plugin'}`)
    const plan = toPublicProjectPlan(
      planGraduate({
        prototypeId,
        workspaceDir: ws._absDir,
        targetDir: join(ws._absDir, folder),
        name: name || undefined,
        profile,
      }),
    )
    return {
      ...plan,
      source: `${ws.label}/${CREATED_PLUGINS_DIR}/${prototypeId}`,
      target: `${ws.label}/${folder}`,
      nextSteps: redactNextStepsFolder(plan.nextSteps, folder),
      recommendedCommand: `npx dsh-plugin-toolchain graduate ${plan.prototypeId} --name ${plan.packageName} --dir ./${folder} --profile ${profile}`,
    }
  }
  if (action === 'init') {
    const proj = reg.projById.get(projectId)
    if (!proj) throw new Error(`Unknown or unauthorized projectId: ${JSON.stringify(projectId)}`)
    const raw = planTierBootstrap({ dir: proj._absDir, profile })
    const pub = omitKeys(raw, [
      '_pendingFiles',
      '_nextPackageJson',
      'resolvedDir',
      'packageJsonPath',
    ])
    return { ok: true, kind: 'init', projectId: proj.projectId, target: proj.label, ...pub }
  }
  throw new Error(`Unsupported project plan action: ${JSON.stringify(action)}`)
}

function buildWorkspaceRegistry(allowedWorkspaces, getAuthorizedWorkspaces) {
  const raw = [
    ...(Array.isArray(allowedWorkspaces) ? allowedWorkspaces : []),
    ...(typeof getAuthorizedWorkspaces === 'function' ? getAuthorizedWorkspaces() || [] : []),
  ]
  const seen = new Set()
  const workspaces = []
  for (const item of raw) {
    if (typeof item !== 'string' || !item.trim()) continue
    const abs = resolve(item.trim())
    const key = abs.toLowerCase()
    if (seen.has(key) || !existsSync(abs)) continue
    seen.add(key)
    workspaces.push({
      workspaceId: makeOpaqueId('ws', abs),
      label: basename(abs) || abs,
      hasCreatedPrototypes: existsSync(join(abs, CREATED_PLUGINS_DIR)),
      _absDir: abs,
    })
  }
  const wsById = new Map()
  const projById = new Map()
  const publicProjects = []
  for (const ws of workspaces) {
    wsById.set(ws.workspaceId, ws)
    for (const proj of discoverProjectsUnderWorkspace(ws._absDir)) {
      projById.set(proj.projectId, proj)
      publicProjects.push(omitKeys(proj, ['_absDir']))
    }
  }
  return {
    workspaces: workspaces.map((ws) => omitKeys(ws, ['_absDir'])),
    projects: publicProjects,
    wsById,
    projById,
  }
}

async function runAuditTarget({
  profileDir,
  packageSpec,
  bundleName,
  depsTree,
  timeoutMs,
  signal,
  fetchImpl,
  registry,
}) {
  const netOpts = {
    ...(fetchImpl ? { fetchImpl } : {}),
    ...(registry ? { registry } : {}),
  }
  if (bundleName) {
    const localDir = resolveTrustedInstalledBundleDir(profileDir, bundleName)
    if (localDir) {
      return {
        source: 'local',
        rawReport: await runAuditPackage({
          dir: localDir,
          depsTree,
          timeoutMs,
          signal,
          ...netOpts,
        }),
      }
    }
    return {
      source: 'registry',
      rawReport: await runAuditPackage({
        packageSpec: bundleName,
        depsTree,
        timeoutMs,
        signal,
        ...netOpts,
      }),
    }
  }
  if (!packageSpec) throw new Error('auditPackage requires packageSpec or bundleName')
  return {
    source: 'registry',
    rawReport: await runAuditPackage({ packageSpec, depsTree, timeoutMs, signal, ...netOpts }),
  }
}

/**
 * 创建受控的 ToolchainService 实例。
 */
export function createToolchainService({
  allowedWorkspaces = [],
  profileDir = null,
  dshCli = null,
  getAuthorizedWorkspaces = null,
  fetchImpl = null,
  registry = null,
} = {}) {
  const recentReports = []
  const auditCacheByPackage = new Map()
  let cachedRuntimeVersion = undefined

  function pushRecent(entry) {
    recentReports.unshift(entry)
    if (recentReports.length > MAX_RECENT_REPORTS) recentReports.length = MAX_RECENT_REPORTS
  }

  function buildRegistry() {
    return buildWorkspaceRegistry(allowedWorkspaces, getAuthorizedWorkspaces)
  }

  async function detectRuntimeVersionOnce(signal) {
    if (cachedRuntimeVersion !== undefined) return cachedRuntimeVersion
    const cliInfo = resolveExistingDshCli(dshCli)
    if (!cliInfo.found || !cliInfo.cli) {
      cachedRuntimeVersion = null
      return null
    }
    try {
      const r = await runAsyncDsh(cliInfo.cli, ['--version'], { timeoutMs: 6000, signal })
      cachedRuntimeVersion = r.status === 0 ? r.stdout.trim().split(/\r?\n/)[0] || null : null
    } catch {
      cachedRuntimeVersion = null
    }
    return cachedRuntimeVersion
  }

  return {
    getOverview() {
      const reg = buildRegistry()
      return {
        ok: true,
        workspaces: reg.workspaces,
        projects: reg.projects,
        recentReports: [...recentReports],
        cachedPackages: [...auditCacheByPackage.keys()],
      }
    },

    getCachedAudit(packageName) {
      if (typeof packageName !== 'string') return null
      return auditCacheByPackage.get(packageName.trim()) || null
    },

    async auditPackage({
      packageSpec,
      bundleName,
      depsTree = false,
      timeoutMs = 30000,
      signal,
    } = {}) {
      const { source, rawReport } = await runAuditTarget({
        profileDir,
        packageSpec,
        bundleName,
        depsTree: Boolean(depsTree),
        timeoutMs,
        signal,
        fetchImpl,
        registry,
      })
      const envelope = normalizeAuditEnvelope(rawReport, { source })
      if (envelope.packageName) auditCacheByPackage.set(envelope.packageName, envelope)
      pushRecent({
        kind: 'audit',
        label: envelope.resolvedSpec || packageSpec || bundleName,
        risk: envelope.risk,
        ok: envelope.ok,
        source: envelope.source,
        auditedAt: envelope.auditedAt,
      })
      return envelope
    },

    async inspectProject({ projectId, signal } = {}) {
      const reg = buildRegistry()
      const proj = reg.projById.get(projectId)
      if (!proj) throw new Error(`Unknown or unauthorized projectId: ${JSON.stringify(projectId)}`)
      const runtimeVersion = await detectRuntimeVersionOnce(signal)
      const report = buildInspectProjectReport({ proj, runtimeVersion, dshCli })
      pushRecent({
        kind: 'project',
        label: `${report.name || proj.label}@${report.version || '-'}`,
        risk: report.ok ? 'clean' : 'review',
        ok: report.ok,
        source: 'local',
        auditedAt: report.checkedAt,
      })
      return report
    },

    listPrototypes({ workspaceId } = {}) {
      const reg = buildRegistry()
      const ws = reg.wsById.get(workspaceId)
      if (!ws)
        throw new Error(`Unknown or unauthorized workspaceId: ${JSON.stringify(workspaceId)}`)
      const listing = listCreatedPrototypes({ workspaceDir: ws._absDir })
      return {
        ok: true,
        workspaceId: ws.workspaceId,
        workspaceLabel: ws.label,
        exists: listing.exists,
        prototypes: listing.prototypes.map((p) => omitKeys(p, ['dir'])),
      }
    },

    planProject(params = {}) {
      return buildProjectPlanForRegistry(buildRegistry(), params)
    },

    planVerification({ projectId, stages = ['static', 'unit', 'load'] } = {}) {
      const reg = buildRegistry()
      const proj = reg.projById.get(projectId)
      if (!proj) throw new Error(`Unknown or unauthorized projectId: ${JSON.stringify(projectId)}`)
      const plan = planVerification({ dir: proj._absDir, stages, dshCli })
      const safeLoad = omitKeys(plan.stages.load, ['dshCli'])
      return {
        ...plan,
        projectId: proj.projectId,
        label: proj.label,
        resolvedDir: proj.label,
        stages: { ...plan.stages, load: safeLoad },
        recommendedCommands: buildRelativeVerifyCommands(proj.label),
      }
    },
  }
}
