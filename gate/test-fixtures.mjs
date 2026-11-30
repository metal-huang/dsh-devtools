// 仅供测试使用：统一隔离 TEMP、假 dsh shim 与子进程输出收集，避免各回归测试复制安全夹具。
import { spawn } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

/** 建一个带独立 TEMP/TMP/TMPDIR 的夹具；清除会指向真实 home 或改变清理行为的环境。 */
export function createIsolatedTemp(prefix) {
  // 与 isolated-env 的 OWN_PREFIXES 对齐；这里不静态加载被测模块，避免提前锁死它的 TEMP。
  const base = mkdtempSync(join(tmpdir(), `dsh-isolated-env-test-fixture-${prefix}`))
  const temp = join(base, 'temp')
  mkdirSync(temp)
  const env = { ...process.env, TEMP: temp, TMP: temp, TMPDIR: temp }
  for (const name of ['DSH_E2E_HOME', 'DSH_HOME', 'DSH_E2E_DRY_RUN', 'DSH_E2E_NO_SWEEP']) {
    delete env[name]
  }
  return { base, temp, env }
}

/** 当前测试文件进程改用隔离 TEMP；返回给 node:test after() 的恢复与安全清理函数。 */
export function isolateProcessTemp(prefix) {
  const fixture = createIsolatedTemp(prefix)
  const tempNames = ['TEMP', 'TMP', 'TMPDIR']
  const clearNames = ['DSH_E2E_HOME', 'DSH_HOME', 'DSH_E2E_DRY_RUN', 'DSH_E2E_NO_SWEEP']
  const names = [...tempNames, ...clearNames]
  const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]))
  for (const name of tempNames) process.env[name] = fixture.temp
  for (const name of clearNames) delete process.env[name]
  return async () => {
    for (const name of names) {
      if (previous[name] === undefined) delete process.env[name]
      else process.env[name] = previous[name]
    }
    const { safeRemoveHome } = await import('../packages/dsh-isolated-env/src/index.mjs')
    const result = await safeRemoveHome(fixture.base, {
      reason: 'test-fixture-cleanup',
      // 夹具根由 createIsolatedTemp 独占创建，早于隔离 TEMP 切换，因此不是 createTempHome 产物。
      allowLegacyUnowned: true,
    })
    if (!result.removed) throw new Error(`测试夹具清理失败: ${JSON.stringify(result)}`)
  }
}

/** 为已写好的 fake-dsh.mjs 创建当前平台可执行 shim。 */
export function writeFakeDshShim(base) {
  if (process.platform === 'win32') {
    const cli = join(base, 'fake-dsh.cmd')
    writeFileSync(cli, '@echo off\r\nnode "%~dp0fake-dsh.mjs" %*\r\n')
    return cli
  }
  const cli = join(base, 'fake-dsh.sh')
  writeFileSync(cli, '#!/bin/sh\nexec node "$(dirname "$0")/fake-dsh.mjs" "$@"\n')
  chmodSync(cli, 0o755)
  return cli
}

/** 启动 Node ESM 片段并收集输出；调用方可 await done，也可保留 child 做故障回收。 */
export function spawnNodeScript(script, { env, extraEnv = {}, label = '子进程' }) {
  const child = spawn(process.execPath, ['--input-type=module', '-e', script], {
    env: { ...env, ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let stdout = ''
  let stderr = ''
  child.stdout.on('data', (d) => (stdout += String(d)))
  child.stderr.on('data', (d) => (stderr += String(d)))
  const done = new Promise((resolveRun, reject) => {
    child.once('error', reject)
    child.once('exit', (code) => {
      if (code === 0) resolveRun({ stdout, stderr })
      else reject(new Error(`${label}退出 ${code}\n${stdout}\n${stderr}`))
    })
  })
  return { child, done }
}

export async function runNodeScript(script, env, extraEnv = {}) {
  const { done } = spawnNodeScript(script, { env, extraEnv })
  return done
}

export function normalizeHomePath(path) {
  const value = resolve(path)
  return process.platform === 'win32' ? value.toLowerCase() : value
}
