// 异步子进程执行器：零 spawnSync 阻塞，完整支持 AbortSignal 实时取消、超时预算、进程树强杀与有限收敛。
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { buildCmdline } from 'dsh-plugin-compat'

export const DEFAULT_PROC_TIMEOUT_MS = 15_000
const TASKKILL_TIMEOUT_MS = 5_000
const CLOSE_SETTLE_GRACE_MS = 2_000
const MAX_OUTPUT_BYTES = 1024 * 1024

export function createAbortError(message = 'Operation aborted', cause) {
  const err = new Error(message, cause === undefined ? undefined : { cause })
  err.name = 'AbortError'
  return err
}

export function createTimeoutError(command, timeoutMs) {
  const err = new Error(`Command timed out after ${timeoutMs}ms: ${command}`)
  err.name = 'TimeoutError'
  err.code = 'ETIMEDOUT'
  return err
}

function isWindowsShellTarget(command, explicitShell) {
  if (typeof explicitShell === 'boolean') return explicitShell
  if (process.platform !== 'win32') return false
  if (/\.(?:cmd|bat)$/i.test(command)) return true
  return !/[\\/]/.test(command) && !/\.exe$/i.test(command)
}

function appendCapped(chunks, chunk, state) {
  if (state.bytes >= MAX_OUTPUT_BYTES) return
  const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8')
  const remaining = MAX_OUTPUT_BYTES - state.bytes
  chunks.push(buf.length <= remaining ? buf : buf.subarray(0, remaining))
  state.bytes += Math.min(buf.length, remaining)
}

function runBoundedHelper(cmd, args, timeoutMs) {
  return new Promise((resolve) => {
    let done = false
    const finish = () => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve()
    }
    const helper = spawn(cmd, args, { stdio: 'ignore', windowsHide: true })
    const timer = setTimeout(() => {
      try {
        helper.kill('SIGKILL')
      } catch {}
      finish()
    }, timeoutMs)
    timer.unref?.()
    helper.once('error', finish)
    helper.once('close', finish)
  })
}

function runTaskkill(pid, timeoutMs = TASKKILL_TIMEOUT_MS) {
  return runBoundedHelper('taskkill', ['/PID', String(pid), '/T', '/F'], timeoutMs)
}

function killWindowsOrphanChildren(parentPid, timeoutMs = TASKKILL_TIMEOUT_MS) {
  const pid = Number(parentPid)
  if (!Number.isInteger(pid) || pid <= 0) return Promise.resolve()
  const script = `Get-CimInstance Win32_Process -Filter "ParentProcessId=${pid}" | ForEach-Object { taskkill /PID $_.ProcessId /T /F 2>$null }`
  return runBoundedHelper(
    'powershell',
    ['-NoProfile', '-NonInteractive', '-Command', script],
    timeoutMs,
  )
}

function signalPosixGroup(pid, sig) {
  try {
    process.kill(-pid, sig)
    return true
  } catch (err) {
    return err?.code !== 'ESRCH'
  }
}

function killDirectChild(child, sig) {
  if (child.exitCode !== null || child.signalCode !== null) return
  try {
    child.kill(sig)
  } catch {}
}

async function killPosixTree(child) {
  // POSIX：进程组存活与直接子进程退出解耦，即使父子进程已退也向整个 -pid 进程组发信号。
  const groupAlive = signalPosixGroup(child.pid, 'SIGTERM')
  killDirectChild(child, 'SIGTERM')
  if (!groupAlive && (child.exitCode !== null || child.signalCode !== null)) return
  await new Promise((resolve) => setTimeout(resolve, 150))
  signalPosixGroup(child.pid, 'SIGKILL')
  killDirectChild(child, 'SIGKILL')
}

export async function killProcessTree(child, { taskkillTimeoutMs = TASKKILL_TIMEOUT_MS } = {}) {
  if (!child || child.pid === undefined) return
  if (process.platform === 'win32') {
    if (child.exitCode === null && child.signalCode === null) {
      await runTaskkill(child.pid, taskkillTimeoutMs)
      killDirectChild(child, 'SIGKILL')
    } else {
      // 直接子进程已提前退出但流未关闭：按 ParentProcessId 清理残留孙进程树。
      await killWindowsOrphanChildren(child.pid, taskkillTimeoutMs)
    }
    return
  }
  await killPosixTree(child)
}

function spawnTarget(command, args, { env, cwd, shell, replaceEnv = false, detached }) {
  const useShell = isWindowsShellTarget(command, shell)
  const effectiveDetached = typeof detached === 'boolean' ? detached : process.platform !== 'win32'
  const opts = {
    cwd,
    env: env ? (replaceEnv ? { ...env } : { ...process.env, ...env }) : process.env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    detached: effectiveDetached,
  }
  if (useShell) {
    return spawn(buildCmdline(command, args), { ...opts, shell: true })
  }
  return spawn(command, args, { ...opts, shell: false })
}

function destroyChildStreams(child) {
  try {
    child.stdout?.destroy()
  } catch {}
  try {
    child.stderr?.destroy()
  } catch {}
}

/**
 * 异步执行命令；在 signal 中止或超过 timeoutMs 时强杀整个进程树，
 * 并在有限收敛上限后主动销毁流与 settle，确保绝不永久挂起。
 */
export function runAsyncCommand(
  command,
  args = [],
  {
    env,
    cwd,
    signal,
    timeoutMs = DEFAULT_PROC_TIMEOUT_MS,
    shell,
    replaceEnv = false,
    closeGraceMs = CLOSE_SETTLE_GRACE_MS,
    detached,
  } = {},
) {
  if (signal?.aborted) {
    return Promise.reject(createAbortError(`aborted before starting ${command}`, signal.reason))
  }
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return Promise.reject(new RangeError('timeoutMs must be a positive finite number'))
  }

  return new Promise((resolve, reject) => {
    const child = spawnTarget(command, args, { env, cwd, shell, replaceEnv, detached })
    const outChunks = []
    const errChunks = []
    const outState = { bytes: 0 }
    const errState = { bytes: 0 }
    let settled = false
    let terminationReason = null
    let killPromise = null
    let graceTimer = null

    child.stdout?.on('data', (chunk) => appendCapped(outChunks, chunk, outState))
    child.stderr?.on('data', (chunk) => appendCapped(errChunks, chunk, errState))

    const cleanup = () => {
      clearTimeout(timer)
      clearTimeout(graceTimer)
      signal?.removeEventListener('abort', onAbort)
    }

    const buildSnapshot = (status, exitSignal, error) => ({
      status,
      signal: exitSignal,
      stdout: Buffer.concat(outChunks).toString('utf8'),
      stderr: Buffer.concat(errChunks).toString('utf8'),
      error,
    })

    const finish = async (result) => {
      if (settled) return
      settled = true
      cleanup()
      if (killPromise) await killPromise
      if (terminationReason === 'aborted') {
        reject(createAbortError(`${command} aborted`, signal?.reason))
        return
      }
      if (terminationReason === 'timedOut') {
        reject(createTimeoutError(command, timeoutMs))
        return
      }
      resolve(result)
    }

    const triggerKill = (reason) => {
      if (terminationReason) return
      terminationReason = reason
      killPromise = killProcessTree(child).catch(() => {})
      killPromise.finally(() => {
        if (settled) return
        graceTimer = setTimeout(() => {
          destroyChildStreams(child)
          void finish(buildSnapshot(child.exitCode, child.signalCode, null))
        }, closeGraceMs)
        graceTimer.unref?.()
      })
    }

    const onAbort = () => triggerKill('aborted')
    signal?.addEventListener('abort', onAbort, { once: true })
    const timer = setTimeout(() => triggerKill('timedOut'), timeoutMs)
    timer.unref?.()

    child.once('error', (error) => {
      void finish(buildSnapshot(null, null, error))
    })
    child.once('close', (status, exitSignal) => {
      void finish(buildSnapshot(status, exitSignal, null))
    })
  })
}

export function runAsyncDsh(dshCli, args = [], opts = {}) {
  return runAsyncCommand(dshCli, args, opts)
}

function searchPathForBinary(name, pathEnv = process.env.PATH || '') {
  const dirs = String(pathEnv).split(delimiter).filter(Boolean)
  const exts =
    process.platform === 'win32'
      ? ['', ...(process.env.PATHEXT || '.CMD;.EXE;.BAT;.COM').split(';').filter(Boolean)]
      : ['']
  const hasExt = /\.[A-Za-z0-9]+$/.test(name)
  const candidates = hasExt ? [name] : exts.map((ext) => `${name}${ext.toLowerCase()}`)
  for (const dir of dirs) {
    for (const candidate of candidates) {
      const full = join(dir, candidate)
      if (existsSync(full)) return full
    }
  }
  return null
}

function checkCliCandidate(raw, source, pathEnv) {
  const trimmed = typeof raw === 'string' ? raw.trim() : ''
  if (!trimmed) return null
  if (/[\\/]/.test(trimmed)) {
    return { cli: trimmed, found: existsSync(trimmed), source }
  }
  const hit = searchPathForBinary(trimmed, pathEnv)
  return { cli: hit || trimmed, found: Boolean(hit), source }
}

/**
 * 纯文件系统零子进程探测可用的 dsh CLI：优先级 显式入参 > DSH_CLI > PATH。
 */
export function resolveExistingDshCli(explicitCli = null, { env = process.env } = {}) {
  const explicit = checkCliCandidate(explicitCli, 'explicit', env?.PATH)
  if (explicit) return explicit
  const fromEnv = checkCliCandidate(env?.DSH_CLI, 'env', env?.PATH)
  if (fromEnv) return fromEnv
  const names = process.platform === 'win32' ? ['dsh.cmd', 'dsh.exe', 'dsh'] : ['dsh']
  for (const candidate of names) {
    const hit = searchPathForBinary(candidate, env?.PATH)
    if (hit) return { cli: hit, found: true, source: 'path' }
  }
  return { cli: null, found: false, source: 'none' }
}
