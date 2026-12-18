// 能力探测：用"全新 DSH_HOME + shipped profile 模板"跑官方 dump-config / dump-config-schema，
// 记录 支持性/退出码/行数/输出指纹。注意：退出码不可信（0.2.x 的 dump-config-schema 输出了却 RC=1）。
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, dirname, basename } from 'node:path'
import { createHash } from 'node:crypto'
import { runDsh } from './version.mjs'

const sha = (s) => createHash('sha256').update(s).digest('hex').slice(0, 16)

/** 从输出里抽取 patch/error 警告行（仅对 stderr 匹配 error:，对 stdout+stderr 仅精确匹配 patch entry 缺失）。 */
export function extractWarnings(r) {
  const out = []
  const stdoutLines = String(r?.stdout || '').split(/\r?\n/)
  const stderrLines = String(r?.stderr || '').split(/\r?\n/)
  for (const line of stdoutLines) {
    if (/patch: entry .* not found/i.test(line)) out.push(line.trim())
  }
  for (const line of stderrLines) {
    if (/patch: entry .* not found|error:/i.test(line)) out.push(line.trim())
  }
  return out
}

/**
 * 在干净 home 里探测一个 profile 的能力指纹。
 * @param {string} dshCli
 * @param {string} profile shipped 模板名（web/headless/...）
 */
export function probeProfile(dshCli, profile = 'web', { keepHome = false } = {}) {
  const dryRun = process.env.DSH_E2E_DRY_RUN === '1'
  const home = mkdtempSync(join(tmpdir(), 'dsh-compat-'))
  try {
    mkdirSync(join(home, 'profiles', profile), { recursive: true })
  } catch {}
  const env = { DSH_HOME: home }
  const dump = runDsh(dshCli, ['--profile', profile, '--dump-config'], { env })
  const schema = runDsh(dshCli, ['--profile', profile, '--dump-config-schema'], { env })
  const homeResult = finishProbeHome(home, { keepHome, dryRun })
  const out = {
    profile,
    ...homeResult,
    dumpConfig: {
      supported: (dump.stdout || '').trim().length > 0,
      exitCode: dump.status,
      lines: (dump.stdout || '').split('\n').length,
      sha: sha(dump.stdout || ''),
      warnings: extractWarnings(dump),
    },
    dumpSchema: {
      // 官方在 0.2.x 会输出 schema 却返回 RC=1，所以"支持性"看输出而别看退出码
      supported: (schema.stdout || '').trim().length > 0,
      exitCode: schema.status,
      lines: (schema.stdout || '').split('\n').length,
      sha: sha(schema.stdout || ''),
    },
  }
  return out
}

/** 统一返回 home 的真实处置结果；导出仅供同包测试注入守卫失败，包根 API 不变。 */
export function finishProbeHome(home, { keepHome, dryRun }) {
  if (keepHome) return { home, dryRun, cleanup: 'kept' }
  if (dryRun) {
    console.log(`[cleanup][dry-run] 保留 compat 探针 home（未删除）: ${home}`)
    return { home, dryRun, cleanup: 'dry-run-kept' }
  }
  if (!removeProbeHome(home)) return { home, dryRun, cleanup: 'failed' }
  return { home: '(temp, removed)', dryRun, cleanup: 'removed' }
}

/** 本地守卫：只删「系统临时目录下、以本包前缀 dsh-compat- 开头」的探针 home；返回真实删除结果。 */
function removeProbeHome(home) {
  const abs = resolve(home)
  if (dirname(abs) !== tmpdir() || !basename(abs).startsWith('dsh-compat-')) {
    console.error(`[cleanup][FAILED] 拒绝删除非本包临时目录: ${abs}`)
    return false
  }
  try {
    rmSync(abs, { recursive: true, force: true })
    return true
  } catch (e) {
    console.error(`[cleanup][FAILED] ${abs} 删除失败: ${(e && e.message) || e}`)
    return false
  }
}
