// Dev Verify 协调器：负责一次性 Worker 进程拉起、总 deadline、单工程/全局并发锁与取消清理。

import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createAbortError, killProcessTree } from '../async-proc.mjs'
import { resolveTargetDir } from '../tools.mjs'
import { VERIFY_STAGES, planVerification } from './plan.mjs'

const WORKER_SCRIPT = fileURLToPath(new URL('./worker.mjs', import.meta.url))
const activeByProject = new Set()
let activeGlobalDynamic = false

function defaultTimeoutForStages(stages) {
  if (stages.includes('e2e')) return 180_000
  if (stages.includes('load')) return 90_000
  if (stages.includes('unit')) return 60_000
  return 15_000
}

function spawnVerifyWorker(task, { timeoutMs, signal }) {
  return new Promise((resolvePromise, rejectPromise) => {
    if (signal?.aborted) {
      rejectPromise(createAbortError('verify aborted before launch', signal.reason))
      return
    }
    const child = spawn(process.execPath, [WORKER_SCRIPT], {
      cwd: task.dir,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    let settled = false

    const finish = (err, value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (signal && onAbort) signal.removeEventListener('abort', onAbort)
      if (err) rejectPromise(err)
      else resolvePromise(value)
    }

    const onAbort = () => {
      void killProcessTree(child)
      finish(createAbortError('verify cancelled', signal?.reason))
    }
    if (signal) signal.addEventListener('abort', onAbort, { once: true })

    const timer = setTimeout(() => {
      void killProcessTree(child)
      const err = new Error(`Verify worker timed out after ${timeoutMs}ms`)
      err.code = 'ETIMEDOUT'
      finish(err)
    }, timeoutMs + 5000)

    child.stdout.on('data', (chunk) => {
      if (stdout.length < 2 * 1024 * 1024) stdout += chunk.toString('utf8')
    })
    child.stderr.on('data', (chunk) => {
      if (stderr.length < 256 * 1024) stderr += chunk.toString('utf8')
    })
    child.once('error', (err) => finish(err))
    child.once('close', (code) => {
      try {
        const parsed = JSON.parse(stdout.trim())
        finish(null, parsed)
      } catch {
        finish(
          new Error(
            `Verify worker exited ${code} without valid JSON report: ${stderr.trim() || stdout.slice(0, 300)}`,
          ),
        )
      }
    })

    child.stdin.end(JSON.stringify(task), 'utf8')
  })
}

/**
 * 运行验证协调器：plan=true 仅静态规划；否则通过一次性 Worker 子进程执行所选阶段。
 */
export async function runVerify({
  dir,
  baseCwd = null,
  stages = ['static'],
  planOnly = false,
  dshCli = null,
  timeoutMs,
  signal,
} = {}) {
  const uniqueStages = [...new Set(stages.length > 0 ? stages : ['static'])]
  for (const s of uniqueStages) {
    if (!VERIFY_STAGES.includes(s)) {
      throw new Error(`Unsupported verify stage ${JSON.stringify(s)}`)
    }
  }
  if (planOnly) {
    return {
      mode: 'plan',
      ...planVerification({ dir, baseCwd, stages: uniqueStages, dshCli }),
    }
  }

  const resolvedDir = resolveTargetDir(dir, { field: 'dir', baseCwd, allowDefault: true })
  const isDynamic = uniqueStages.some((s) => s !== 'static')
  const lockKey = resolvedDir.toLowerCase()

  if (isDynamic) {
    if (activeByProject.has(lockKey)) {
      throw new Error(`Another dynamic verification is already running for ${resolvedDir}`)
    }
    if (activeGlobalDynamic) {
      throw new Error(
        'Another dynamic verification is already running on this host; wait for it to finish',
      )
    }
    activeByProject.add(lockKey)
    activeGlobalDynamic = true
  }

  const effectiveTimeout = Number.isFinite(timeoutMs)
    ? timeoutMs
    : defaultTimeoutForStages(uniqueStages)
  try {
    return await spawnVerifyWorker(
      { dir: resolvedDir, stages: uniqueStages, dshCli, timeoutMs: effectiveTimeout },
      { timeoutMs: effectiveTimeout, signal },
    )
  } finally {
    if (isDynamic) {
      activeByProject.delete(lockKey)
      activeGlobalDynamic = false
    }
  }
}
