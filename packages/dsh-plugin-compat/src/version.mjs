// 版本探测 + 安全调用 dsh CLI（跨平台：Windows 的 .cmd 需 shell）。
import { spawnSync } from 'node:child_process'

/** 把一组参数拼成可 `shell:true` 执行的命令行。**始终**给 exe 与每个参数加引号，避免 `&|;>` 等被 shell 解释（命令注入）。 */
export function buildCmdline(dshCli, args) {
  const q = (s) => '"' + String(s).replace(/"/g, '\\"') + '"'
  return [q(dshCli), ...args.map(q)].join(' ')
}

/** 跑 dsh CLI，返回 {status, stdout, stderr, error}。始终经 shell，避开 .cmd/.sh 直 spawn 问题。 */
export function runDsh(dshCli, args, { env, cwd } = {}) {
  const cmdline = buildCmdline(dshCli, args)
  const r = spawnSync(cmdline, {
    encoding: 'utf8',
    shell: true,
    env: { ...process.env, ...(env || {}) },
    cwd,
    timeout: 120000,
  })
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '', error: r.error }
}

/** 探测 DSH 版本（首行）。 */
export function detectVersion(dshCli) {
  const r = runDsh(dshCli, ['--version'])
  const first = (r.stdout || '').trim().split('\n')[0] || ''
  return {
    dshCli,
    version: first,
    ok: r.status === 0 && !!first,
    firstStderrLine: (r.stderr || '').trim().split('\n')[0] || '',
  }
}
