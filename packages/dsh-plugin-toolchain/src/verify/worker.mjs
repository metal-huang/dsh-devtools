#!/usr/bin/env node
// 一次性隔离验证 Worker：由 coordinator 通过独立 Node 子进程拉起。
// 关键安全原则：常驻 DSH Host 绝不直接 import 被测插件；被测代码的导入、单测与隔离加载
// 全部局限在这个一次性子进程内，结束即退出，不留常驻后台进程，且独立报告清理状态。

import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { runFileChecks } from 'dsh-plugin-diagnose'
import { resolveExistingDshCli, runAsyncCommand, runAsyncDsh } from '../async-proc.mjs'
import { inspectPluginManifest, runPreflight, runPublishCheck } from '../tools.mjs'
import {
  ISOLATION_BOUNDARY_NOTE,
  discoverUnitTestFiles,
  evaluatePluginDeclaredCompat,
  findE2eConfigFile,
  resolveE2eCliBin,
  summarizeReleaseReadiness,
} from './plan.mjs'

const UI_LOG_LIMIT = 64 * 1024

function minimalWorkerEnv(extra = {}) {
  const keep = [
    'PATH',
    'Path',
    'SYSTEMROOT',
    'SystemRoot',
    'COMSPEC',
    'ComSpec',
    'TEMP',
    'TMP',
    'HOME',
    'USERPROFILE',
    'NODE_ENV',
  ]
  const out = {}
  for (const k of keep) {
    if (process.env[k] !== undefined) out[k] = process.env[k]
  }
  return { ...out, DSH_TELEMETRY_DISABLED: '1', ...extra }
}

function trimLog(text, limit = UI_LOG_LIMIT) {
  const s = String(text || '')
  if (Buffer.byteLength(s, 'utf8') <= limit) return { text: s, truncated: false }
  return {
    text: s.slice(0, Math.floor(limit / 2)) + '\n... [output truncated] ...',
    truncated: true,
  }
}

function remainingBudget(deadlineMs, minMs = 1000) {
  return Math.max(minMs, deadlineMs - Date.now())
}

async function detectWorkerRuntimeVersion(dshCli, deadlineMs) {
  const cliInfo = resolveExistingDshCli(dshCli)
  if (!cliInfo.found || !cliInfo.cli || Date.now() >= deadlineMs) return null
  try {
    const vr = await runAsyncDsh(cliInfo.cli, ['--version'], {
      timeoutMs: Math.min(8000, remainingBudget(deadlineMs)),
      env: minimalWorkerEnv(),
      replaceEnv: true,
    })
    return vr.status === 0 ? vr.stdout.trim().split(/\r?\n/)[0] || null : null
  } catch {
    return null
  }
}

async function runStaticStage(targetDir, dshCli, deadlineMs) {
  const started = Date.now()
  const manifest = inspectPluginManifest(targetDir)
  const publish = runPublishCheck({ dir: targetDir, pack: false })
  const preflight = runPreflight({ dir: targetDir })
  const runtimeVersion = await detectWorkerRuntimeVersion(dshCli, deadlineMs)
  const declaredCompat = evaluatePluginDeclaredCompat(targetDir, runtimeVersion)
  const pub = summarizeReleaseReadiness(publish)
  const ok =
    manifest.issues.length === 0 &&
    pub.blockingCount === 0 &&
    preflight.ok &&
    declaredCompat.status !== 'failed'

  return {
    stage: 'static',
    level: 'V0',
    status: ok ? 'passed' : 'failed',
    durationMs: Date.now() - started,
    structure: {
      status: manifest.issues.length === 0 ? 'passed' : 'failed',
      issues: manifest.issues,
      manifest,
    },
    declaredCompat,
    publishCheck: pub.summary,
    preflight: {
      status: preflight.checked ? (preflight.ok ? 'passed' : 'failed') : 'skipped',
      checked: preflight.checked,
      problemCount: preflight.problemCount,
      problems: preflight.problems,
    },
  }
}

async function runUnitStage(targetDir, deadlineMs) {
  const started = Date.now()
  const testFiles = discoverUnitTestFiles(targetDir)
  if (testFiles.length === 0) {
    return {
      stage: 'unit',
      level: 'V1',
      status: 'skipped',
      durationMs: Date.now() - started,
      testFiles: [],
      detail: 'No test/*.test.mjs or test/*.test.js files found',
      output: '',
      truncated: false,
    }
  }
  if (Date.now() >= deadlineMs) {
    return {
      stage: 'unit',
      level: 'V1',
      status: 'timed_out',
      durationMs: Date.now() - started,
      testFiles,
      detail: 'Overall verification deadline exceeded before unit stage',
      output: '',
      truncated: false,
    }
  }
  try {
    const res = await runAsyncCommand(process.execPath, ['--test', ...testFiles], {
      cwd: targetDir,
      timeoutMs: Math.min(60000, remainingBudget(deadlineMs)),
      env: minimalWorkerEnv(),
      replaceEnv: true,
    })
    const combined = [res.stdout, res.stderr].filter(Boolean).join('\n').trim()
    const trimmed = trimLog(combined)
    return {
      stage: 'unit',
      level: 'V1',
      status: res.status === 0 ? 'passed' : 'failed',
      durationMs: Date.now() - started,
      exitCode: res.status,
      testFiles,
      detail:
        res.status === 0
          ? `All ${testFiles.length} test file(s) passed`
          : `Unit tests exited with code ${res.status}`,
      output: trimmed.text,
      truncated: trimmed.truncated,
    }
  } catch (err) {
    return {
      stage: 'unit',
      level: 'V1',
      status: err?.code === 'ETIMEDOUT' ? 'timed_out' : 'failed',
      durationMs: Date.now() - started,
      testFiles,
      detail: err?.message || String(err),
      output: '',
      truncated: false,
    }
  }
}

function resolveHostEntryPath(targetDir, pkg) {
  const exp = pkg?.exports?.['.']
  let candidate = './index.js'
  if (typeof exp === 'string') candidate = exp
  else if (exp && typeof exp === 'object') {
    candidate = exp.import || exp.default || pkg?.main || './index.js'
  } else if (typeof pkg?.main === 'string') {
    candidate = pkg.main
  }
  const abs = resolve(targetDir, candidate)
  return existsSync(abs) ? abs : null
}

async function probeHostActivation(targetDir, pkg) {
  const entryPath = resolveHostEntryPath(targetDir, pkg)
  if (!entryPath) {
    return {
      hostImported: false,
      hostActivated: false,
      error: 'Host entry file declared by package.json does not exist',
      registeredTools: [],
      registeredSkillProviders: [],
      registeredRoutes: [],
      disposedCleanly: false,
    }
  }

  const registeredTools = []
  const registeredSkillProviders = []
  const registeredRoutes = []
  const disposers = []

  const spyCtx = {
    effect(fn) {
      if (typeof fn === 'function') {
        const d = fn()
        if (typeof d === 'function') disposers.push(d)
      }
      return () => {}
    },
    inject(services, mount) {
      if (typeof mount !== 'function') return
      const res = mount(spyCtx)
      if (typeof res === 'function') disposers.push(res)
    },
    tools: {
      register(def) {
        if (def?.name) registeredTools.push(String(def.name))
        return () => {}
      },
    },
    skills: {
      registerProvider(factory) {
        const p =
          typeof factory === 'function'
            ? factory({ invalidate() {}, signal: new AbortController().signal })
            : factory
        if (p?.name) registeredSkillProviders.push(String(p.name))
        return () => {}
      },
    },
    connection: {
      fetch: {
        register(route) {
          if (route?.path) registeredRoutes.push(String(route.path))
          return () => {}
        },
      },
    },
  }

  try {
    const mod = await import(pathToFileURL(entryPath).href)
    if (typeof mod.apply !== 'function') {
      return {
        hostImported: true,
        hostActivated: false,
        error: 'Host entry module does not export apply(ctx)',
        registeredTools,
        registeredSkillProviders,
        registeredRoutes,
        disposedCleanly: false,
      }
    }
    await mod.apply(spyCtx, {})
    let disposedCleanly = true
    let disposeError = null
    for (const d of disposers) {
      try {
        await d()
      } catch (err) {
        disposedCleanly = false
        if (!disposeError) disposeError = err?.message || String(err)
      }
    }
    return {
      hostImported: true,
      hostActivated: true,
      error: disposeError ? `Host disposer failed: ${disposeError}` : null,
      registeredTools,
      registeredSkillProviders,
      registeredRoutes,
      disposedCleanly,
    }
  } catch (err) {
    return {
      hostImported: false,
      hostActivated: false,
      error: err?.message || String(err),
      registeredTools,
      registeredSkillProviders,
      registeredRoutes,
      disposedCleanly: false,
    }
  }
}

async function loadIsolatedEnvModule(targetDir) {
  try {
    const req = createRequire(join(targetDir, 'package.json'))
    const entry = req.resolve('dsh-isolated-env')
    return await import(pathToFileURL(entry).href)
  } catch {}
  try {
    return await import('dsh-isolated-env')
  } catch {
    return null
  }
}

function setupIsolatedVerifyProfile(tempHome, targetDir, pkgName) {
  const profileDir = join(tempHome, 'profiles', 'verify')
  const nmDir = join(profileDir, 'node_modules')
  mkdirSync(nmDir, { recursive: true })
  const parts = String(pkgName).split('/')
  const linkDest = parts.length === 2 ? join(nmDir, parts[0], parts[1]) : join(nmDir, parts[0])
  if (parts.length === 2) mkdirSync(join(nmDir, parts[0]), { recursive: true })
  symlinkSync(targetDir, linkDest, process.platform === 'win32' ? 'junction' : 'dir')

  writeFileSync(
    join(profileDir, 'package.json'),
    JSON.stringify(
      {
        name: 'dsh-verify-temp-profile',
        private: true,
        dependencies: { [pkgName]: `file:${targetDir}` },
        dsh: { profile: { bundles: [pkgName] } },
      },
      null,
      2,
    ) + '\n',
    'utf8',
  )
  writeFileSync(join(profileDir, 'cordis.patch.yml'), '[]\n', 'utf8')
  return profileDir
}

async function cleanupIsolatedVerifyHome(isolatedMod, tempHome) {
  if (!tempHome) return { status: 'skipped', detail: 'No temporary DSH_HOME created' }
  try {
    const res = await isolatedMod.safeRemoveHome(tempHome, { reason: 'toolchain-verify' })
    if (res && (res.removed === true || res.reason === 'missing')) {
      return { status: 'passed', detail: 'Temporary DSH_HOME cleaned up via safeRemoveHome' }
    }
    return {
      status: 'failed',
      detail: `Temporary DSH_HOME cleanup did not remove directory: ${res?.error || res?.reason || 'unknown'}`,
    }
  } catch (cleanErr) {
    return {
      status: 'failed',
      detail: `Temporary DSH_HOME cleanup failed: ${cleanErr?.message || String(cleanErr)}`,
    }
  }
}

function buildUnsupportedRuntimeProbe(reason, profileReason) {
  return {
    runtime: { status: 'unsupported', detail: reason },
    profileCheck: { status: 'unsupported', detail: profileReason },
    cleanup: { status: 'skipped', detail: 'No temporary DSH_HOME created' },
  }
}

function evaluateDumpProbeResult(diag, dumpRes, pkgName) {
  const dumpCombined = [dumpRes.stdout, dumpRes.stderr].filter(Boolean).join('\n')
  const hasFatalError =
    /\b(SyntaxError|ReferenceError|TypeError|ERR_MODULE_NOT_FOUND|Cannot find module)\b/.test(
      dumpCombined,
    )
  const dumpOk = dumpRes.status === 0 && !hasFatalError
  const diagOk = diag.issues.length === 0 && dumpOk
  const expectedRowFound = dumpOk
    ? Boolean(pkgName && dumpRes.stdout && dumpRes.stdout.includes(pkgName))
    : 'unknown'
  const runtime = {
    status: dumpOk ? 'passed' : 'failed',
    detail: dumpOk
      ? 'Temporary DSH_HOME created and `dsh --dump-config` succeeded'
      : `Temporary DSH_HOME created, but \`dsh --dump-config\` exited ${dumpRes.status}`,
  }
  const profileCheck = {
    status: diagOk ? 'passed' : 'failed',
    diagnoseIssueCount: diag.issues.length,
    diagnoseIssues: diag.issues,
    dumpExitCode: dumpRes.status,
    expectedRowFound,
    detail: diagOk
      ? 'Isolated profile recognized plugin bundle without load exceptions'
      : `Isolated profile check failed (${diag.issues.length} diagnose issue(s), dumpExitCode=${dumpRes.status})`,
  }
  return { runtime, profileCheck }
}

async function runIsolatedRuntimeProbe({ targetDir, pkg, dshCli, deadlineMs }) {
  const cliInfo = resolveExistingDshCli(dshCli)
  const isolatedMod = await loadIsolatedEnvModule(targetDir)
  if (!cliInfo.found || !cliInfo.cli) {
    return buildUnsupportedRuntimeProbe(
      'dsh CLI not found on PATH',
      'Skipped isolated DSH profile check (no dsh CLI)',
    )
  }
  if (!isolatedMod?.createTempHome || !isolatedMod?.safeRemoveHome) {
    return buildUnsupportedRuntimeProbe(
      'dsh-isolated-env is not installed (run `init --profile minimal` + `pnpm install`)',
      'Skipped isolated DSH profile check (no dsh-isolated-env)',
    )
  }

  let tempHome = null
  let runtime = { status: 'unknown', detail: '' }
  let profileCheck = { status: 'unknown', detail: '' }
  try {
    tempHome = await isolatedMod.createTempHome('verify')
    const profileDir = setupIsolatedVerifyProfile(tempHome, targetDir, pkg.name)
    const diag = runFileChecks(profileDir, { plugin: pkg.name })
    const dumpRes = await runAsyncDsh(cliInfo.cli, ['--profile', 'verify', '--dump-config'], {
      timeoutMs: Math.min(35000, remainingBudget(deadlineMs)),
      env: minimalWorkerEnv({ DSH_HOME: tempHome, DSH_AGENTS_HOME: join(tempHome, '.agents') }),
      replaceEnv: true,
    })
    const evaluated = evaluateDumpProbeResult(diag, dumpRes, pkg.name)
    runtime = evaluated.runtime
    profileCheck = evaluated.profileCheck
  } catch (err) {
    runtime = {
      status: err?.code === 'ETIMEDOUT' ? 'timed_out' : 'failed',
      detail: err?.message || String(err),
    }
    profileCheck = { status: 'unknown', detail: 'Did not complete due to runtime error' }
  }

  const cleanup = await cleanupIsolatedVerifyHome(isolatedMod, tempHome)
  return { runtime, profileCheck, cleanup }
}

function evaluateBehaviorLayer(unitStageResult, hasRegisteredCapability) {
  if (unitStageResult?.status === 'passed') {
    return {
      status: 'passed',
      detail: `Plugin unit assertions passed (${unitStageResult.testFiles.length} test file(s))`,
    }
  }
  if (unitStageResult?.status === 'failed') {
    return { status: 'failed', detail: 'Plugin unit assertions failed' }
  }
  if (hasRegisteredCapability) {
    return {
      status: 'skipped',
      detail: 'No plugin-specific behavioral assertions ran in this stage (pass --unit or --e2e)',
    }
  }
  return {
    status: 'warning',
    detail:
      'Host apply() activated without error, but registered 0 tools/skills/routes and declares no client bundle',
  }
}

function buildInvalidManifestLoadResult(started, issues) {
  return {
    stage: 'load',
    level: 'V2',
    status: 'failed',
    durationMs: Date.now() - started,
    layers: {
      runtime: { status: 'skipped', detail: 'Skipped due to invalid plugin manifest' },
      plugin: {
        status: 'failed',
        bundleDiscovered: false,
        expectedRowFound: false,
        hostActivated: false,
        issues,
      },
      behavior: { status: 'skipped', detail: 'Skipped due to invalid plugin manifest' },
    },
    cleanup: { status: 'skipped', detail: 'No temporary DSH_HOME created' },
  }
}

function readTargetPkgJson(targetDir) {
  try {
    return JSON.parse(readFileSync(join(targetDir, 'package.json'), 'utf8'))
  } catch {
    return null
  }
}

function hasPluginCapabilities(hostProbe, pkg) {
  return (
    hostProbe.registeredTools.length > 0 ||
    hostProbe.registeredSkillProviders.length > 0 ||
    hostProbe.registeredRoutes.length > 0 ||
    Boolean(pkg?.dsh?.client)
  )
}

function resolveLoadOverallStatus(pluginOk, runtimeProbe, behavior) {
  if (
    !pluginOk ||
    runtimeProbe.runtime.status === 'failed' ||
    runtimeProbe.cleanup.status === 'failed' ||
    behavior.status === 'failed'
  ) {
    return 'failed'
  }
  if (runtimeProbe.runtime.status === 'timed_out') return 'timed_out'
  if (runtimeProbe.runtime.status === 'unsupported') return 'partial'
  return 'passed'
}

async function runLoadStage(targetDir, dshCli, deadlineMs, unitStageResult) {
  const started = Date.now()
  const manifest = inspectPluginManifest(targetDir)
  const pkg = readTargetPkgJson(targetDir)
  if (!pkg || manifest.issues.length > 0) {
    return buildInvalidManifestLoadResult(started, manifest.issues)
  }

  const hostProbe = await probeHostActivation(targetDir, pkg)
  const runtimeProbe = await runIsolatedRuntimeProbe({ targetDir, pkg, dshCli, deadlineMs })
  const pluginOk =
    hostProbe.hostActivated &&
    hostProbe.disposedCleanly &&
    runtimeProbe.profileCheck.status !== 'failed'
  const behavior = evaluateBehaviorLayer(unitStageResult, hasPluginCapabilities(hostProbe, pkg))
  const overallStatus = resolveLoadOverallStatus(pluginOk, runtimeProbe, behavior)
  const expectedRowFound =
    runtimeProbe.profileCheck.expectedRowFound !== undefined
      ? runtimeProbe.profileCheck.expectedRowFound
      : 'unknown'

  return {
    stage: 'load',
    level: 'V2',
    status: overallStatus,
    durationMs: Date.now() - started,
    layers: {
      runtime: runtimeProbe.runtime,
      plugin: {
        status: pluginOk ? 'passed' : 'failed',
        bundleDiscovered: Boolean(manifest.hasBundle && manifest.patchPath),
        expectedRowFound,
        hostImported: hostProbe.hostImported,
        hostActivated: hostProbe.hostActivated,
        disposedCleanly: hostProbe.disposedCleanly,
        clientActivationInspected: false,
        registeredTools: hostProbe.registeredTools,
        registeredSkillProviders: hostProbe.registeredSkillProviders,
        registeredRoutes: hostProbe.registeredRoutes,
        profileCheck: runtimeProbe.profileCheck,
        error: hostProbe.error,
      },
      behavior,
    },
    cleanup: runtimeProbe.cleanup,
  }
}

async function runE2eStage(targetDir, deadlineMs) {
  const started = Date.now()
  const cfgName = findE2eConfigFile(targetDir)
  if (!cfgName) {
    return {
      stage: 'e2e',
      level: 'V3',
      status: 'unsupported',
      durationMs: Date.now() - started,
      detail: 'No dsh-e2e.config.mjs or e2e.config.mjs found (run `init --profile e2e`)',
      output: '',
      truncated: false,
    }
  }
  const e2eCli = resolveE2eCliBin(targetDir)
  if (!e2eCli.resolvable || !e2eCli.binPath) {
    return {
      stage: 'e2e',
      level: 'V3',
      status: 'unsupported',
      durationMs: Date.now() - started,
      detail: 'dsh-plugin-e2e is not installed in target workspace',
      output: '',
      truncated: false,
    }
  }
  try {
    const res = await runAsyncCommand(
      process.execPath,
      [e2eCli.binPath, 'run', '--config', cfgName],
      {
        cwd: targetDir,
        timeoutMs: Math.min(180000, remainingBudget(deadlineMs)),
        env: minimalWorkerEnv(),
        replaceEnv: true,
      },
    )
    const trimmed = trimLog([res.stdout, res.stderr].filter(Boolean).join('\n').trim())
    return {
      stage: 'e2e',
      level: 'V3',
      status: res.status === 0 ? 'passed' : 'failed',
      durationMs: Date.now() - started,
      exitCode: res.status,
      configFile: cfgName,
      detail: res.status === 0 ? 'Isolated E2E passed' : `E2E exited with code ${res.status}`,
      output: trimmed.text,
      truncated: trimmed.truncated,
    }
  } catch (err) {
    return {
      stage: 'e2e',
      level: 'V3',
      status: err?.code === 'ETIMEDOUT' ? 'timed_out' : 'failed',
      durationMs: Date.now() - started,
      configFile: cfgName,
      detail: err?.message || String(err),
      output: '',
      truncated: false,
    }
  }
}

const INCOMPLETE_STAGE_STATUSES = new Set(['partial', 'skipped', 'unsupported', 'unknown'])

function summarizeOverallStatus(results, requestedStages) {
  const entries = requestedStages.map((s) => results[s]?.status).filter(Boolean)
  if (entries.length === 0) return 'unsupported'
  if (entries.includes('failed')) return 'failed'
  if (entries.includes('timed_out')) return 'timed_out'
  if (entries.includes('cancelled')) return 'cancelled'
  if (entries.every((s) => s === 'skipped' || s === 'unsupported')) return 'unsupported'
  if (entries.some((s) => INCOMPLETE_STAGE_STATUSES.has(s))) return 'partial'
  if (entries.includes('warning')) return 'warning'
  return 'passed'
}

export async function executeWorkerTask(task) {
  const started = Date.now()
  const targetDir = resolve(task.dir)
  const stages = Array.isArray(task.stages) && task.stages.length > 0 ? task.stages : ['static']
  const timeoutMs = Number.isFinite(task.timeoutMs) ? task.timeoutMs : 90000
  const deadlineMs = started + timeoutMs

  const results = {}
  if (stages.includes('static')) {
    results.static = await runStaticStage(targetDir, task.dshCli || null, deadlineMs)
  }
  if (stages.includes('unit')) {
    results.unit = await runUnitStage(targetDir, deadlineMs)
  }
  if (stages.includes('load')) {
    results.load = await runLoadStage(
      targetDir,
      task.dshCli || null,
      deadlineMs,
      results.unit || null,
    )
  }
  if (stages.includes('e2e')) {
    results.e2e = await runE2eStage(targetDir, deadlineMs)
  }

  const overallStatus = summarizeOverallStatus(results, stages)
  return {
    ok: overallStatus === 'passed',
    status: overallStatus,
    resolvedDir: targetDir,
    stagesRequested: stages,
    executesTargetCode: stages.some((s) => s !== 'static'),
    isolationBoundaryNote: ISOLATION_BOUNDARY_NOTE,
    durationMs: Date.now() - started,
    results,
  }
}

// Standalone child-process entry when spawned by coordinator.mjs.
// Prefers Node IPC channel so plugin stdout noise can never corrupt the structured JSON report.
const isMain =
  process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))
if (isMain) {
  let raw = ''
  process.stdin.setEncoding('utf8')
  for await (const chunk of process.stdin) raw += chunk
  const task = JSON.parse(raw || '{}')
  const report = await executeWorkerTask(task)
  if (typeof process.send === 'function') {
    await new Promise((resolveSend) => {
      process.send({ type: 'verify-report', report }, () => resolveSend())
    })
  } else {
    process.stdout.write(JSON.stringify(report) + '\n')
  }
  process.exit(report.ok ? 0 : 1)
}
