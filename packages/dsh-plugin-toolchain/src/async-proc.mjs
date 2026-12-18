// 异步子进程执行器：零 spawnSync 阻塞，完整支持 AbortSignal 实时取消、超时预算与进程树退出收敛。
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { buildCmdline } from 'dsh-plugin-compat'

export const DEFAULT_PROC_TIMEOUT_MS = 15_000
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

function runTaskkill(pid) {
  return new Promise((resolve) => {
    const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
    })
    killer.once('error', () => resolve())
    killer.once('close', () => resolve())
  })
}

export async function killProcessTree(child) {
  if (!child || child.pid === undefined || child.exitCode !== null || child.signalCode !== null) {
    return
  }
  if (process.platform === 'win32') {
    await runTaskkill(child.pid)
    try {
      child.kill('SIGKILL')
    } catch {}
    return
  }
  try {
    process.kill(-child.pid, 'SIGTERM')
  } catch {
    try {
      child.kill('SIGTERM')
    } catch {}
  }
  await new Promise((resolve) => setTimeout(resolve, 150))
  if (child.exitCode === null && child.signalCode === null) {
    try {
      process.kill(-child.pid, 'SIGKILL')
    } catch {
      try {
        child.kill('SIGKILL')
      } catch {}
    }
  }
}

function spawnTarget(command, args, { env, cwd, shell }) {
  const useShell = isWindowsShellTarget(command, shell)
  const opts = {
    cwd,
    env: env ? { ...process.env, ...env } : process.env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    detached: process.platform !== 'win32',
  }
  if (useShell) {
    return spawn(buildCmdline(command, args), { ...opts, shell: true })
  }
  return spawn(command, args, { ...opts, shell: false })
}

/**
 * 异步执行命令；在 signal 中止或超过 timeoutMs 时立即强杀整个进程树，并等待子进程退出后再 settle。
 */
export function runAsyncCommand(
  command,
  args = [],
  { env, cwd, signal, timeoutMs = DEFAULT_PROC_TIMEOUT_MS, shell } = {},
) {
  if (signal?.aborted) {
    return Promise.reject(createAbortError(`aborted before starting ${command}`, signal.reason))
  }
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return Promise.reject(new RangeError('timeoutMs must be a positive finite number'))
  }

  return new Promise((resolve, reject) => {
    const child = spawnTarget(command, args, { env, cwd, shell })
    const outChunks = []
    const errChunks = []
    const outState = { bytes: 0 }
    const errState = { bytes: 0 }
    let settled = false
    let terminationReason = null
    let killPromise = null

    child.stdout?.on('data', (chunk) => appendCapped(outChunks, chunk, outState))
    child.stderr?.on('data', (chunk) => appendCapped(errChunks, chunk, errState))

    const triggerKill = (reason) => {
      if (terminationReason) return
      terminationReason = reason
      killPromise = killProcessTree(child).catch(() => {})
    }

    const onAbort = () => triggerKill('aborted')
    signal?.addEventListener('abort', onAbort, { once: true })
    const timer = setTimeout(() => triggerKill('timedOut'), timeoutMs)
    timer.unref?.()

    const cleanup = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }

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

    child.once('error', (error) => {
      void finish({
        status: null,
        signal: null,
        stdout: Buffer.concat(outChunks).toString('utf8'),
        stderr: Buffer.concat(errChunks).toString('utf8'),
        error,
      })
    })

    child.once('close', (status, exitSignal) => {
      void finish({
        status,
        signal: exitSignal,
        stdout: Buffer.concat(outChunks).toString('utf8'),
        stderr: Buffer.concat(errChunks).toString('utf8'),
        error: null,
      })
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
