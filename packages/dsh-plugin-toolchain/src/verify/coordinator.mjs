// Dev Verify 协调器：负责一次性 Worker 进程拉起（独立 IPC 通道传输报告、隔离插件 stdout 噪声）、
// 总 deadline、进程内单工程串行锁（跨进程 DSH 实例隔离由 dsh-isolated-env 负责），
// 以及取消/超时先等待进程树彻底回收再释放互斥锁。

import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createAbortError, killProcessTree } from '../async-proc.mjs'
import { resolveTargetDir } from '../tools.mjs'
import { VERIFY_STAGES, planVerification } from './plan.mjs'

const WORKER_SCRIPT = fileURLToPath(new URL('./worker.mjs', import.meta.url))
const activeByProject = new Set()

function defaultTimeoutForStages(stages) {
  if (stages.includes('e2e')) return 180_000
  if (stages.includes('load')) return 90_000
  if (stages.includes('unit')) return 60_000
  return 15_000
}

function waitForClose(closePromise, isClosed, timeoutMs) {
  if (isClosed()) return Promise.resolve(true)
  return new Promise((resolveWait) => {
    const timer = setTimeout(() => resolveWait(false), timeoutMs)
    timer.unref?.()
    closePromise.then(() => {
      clearTimeout(timer)
      resolveWait(true)
    })
  })
}

function destroyWorkerStreams(child) {
  try {
    child.stdout?.destroy()
  } catch {}
  try {
    child.stderr?.destroy()
  } catch {}
  try {
    child.disconnect?.()
  } catch {}
}

async function terminateWorkerAndAwaitClose(child, closePromise, isClosed) {
  if (!isClosed() && child.connected) {
    try {
      child.send({ type: 'cancel' })
    } catch {}
    await waitForClose(closePromise, isClosed, 1500)
  }
  // POSIX 始终对 detached 进程组做一次终态收口（空组即 ESRCH 立即返回），避免孙进程残留。
  if (!isClosed() || process.platform !== 'win32') {
    try {
      await killProcessTree(child)
    } catch {}
  }
  const settled = await waitForClose(closePromise, isClosed, 3000)
  if (!settled) {
    destroyWorkerStreams(child)
    await waitForClose(closePromise, isClosed, 500)
  }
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
      detached: process.platform !== 'win32',
      stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
    })
    let stdout = ''
    let stderr = ''
    let ipcReport = null
    let settled = false
    let terminating = false
    let closed = false
    const isClosed = () => closed
    const closePromise = new Promise((resolveClose) => {
      child.once('close', (code) => {
        closed = true
        resolveClose(code)
      })
    })

    const finish = (err, value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (signal && onAbort) signal.removeEventListener('abort', onAbort)
      if (err) rejectPromise(err)
      else resolvePromise(value)
    }

    const abortWith = async (err) => {
      if (settled || terminating) return
      terminating = true
      clearTimeout(timer)
      await terminateWorkerAndAwaitClose(child, closePromise, isClosed)
      finish(err)
    }

    const onAbort = () => {
      void abortWith(createAbortError('verify cancelled', signal?.reason))
    }
    if (signal) signal.addEventListener('abort', onAbort, { once: true })

    const timer = setTimeout(() => {
      const err = new Error(`Verify worker timed out after ${timeoutMs}ms`)
      err.code = 'ETIMEDOUT'
      void abortWith(err)
    }, timeoutMs + 5000)

    child.on('message', (msg) => {
      if (msg && msg.type === 'verify-report' && msg.report) {
        ipcReport = msg.report
      }
    })
    child.stdout.on('data', (chunk) => {
      if (stdout.length < 256 * 1024) stdout += chunk.toString('utf8')
    })
    child.stderr.on('data', (chunk) => {
      if (stderr.length < 256 * 1024) stderr += chunk.toString('utf8')
    })
    child.once('error', (err) => finish(err))
    closePromise.then((code) => {
      if (terminating) return
      if (ipcReport) {
        finish(null, ipcReport)
        return
      }
      finish(
        new Error(
          `Verify worker exited ${code} without structured IPC report: ${stderr.trim() || stdout.slice(0, 300)}`,
        ),
      )
    })

    child.stdin.end(JSON.stringify(task), 'utf8')
  })
}

/**
 * 运行验证协调器：plan=true 仅静态规划；否则通过一次性 Worker 子进程执行所选阶段。
 * 同进程内按项目目录互斥串行（取消/超时等待子进程树彻底回收后才释放锁）。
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
    activeByProject.add(lockKey)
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
    if (isDynamic) activeByProject.delete(lockKey)
  }
}
