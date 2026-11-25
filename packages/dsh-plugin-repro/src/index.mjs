// dsh-plugin-repro：把一个"可复现现场"打包成一个文件夹，附到 issue 用。
// 只收版本/环境（脱敏）/插件 package.json/诊断结果/可选 e2e 日志——**不采集密钥、不拷 .env/credentials**。
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { runFileChecks, detectVersion } from 'dsh-plugin-compat'

export function collectRepro({ out = '.', plugin = null, profileDir = null, dshCli = null, logs = null, note = null } = {}) {
  const ts = new Date().toISOString().replace(/[:.]/g, '-')
  const dir = resolve(out, 'dsh-repro-' + ts)
  mkdirSync(dir, { recursive: true })
  const files = []
  const write = (name, data) => {
    writeFileSync(join(dir, name), typeof data === 'string' ? data : JSON.stringify(data, null, 2))
    files.push(name)
  }

  const manifest = {
    tool: 'dsh-plugin-repro',
    toolVersion: '0.1.0',
    createdAt: new Date().toISOString(),
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    cwd: process.cwd(),
  }
  if (dshCli) {
    try {
      const v = detectVersion(dshCli)
      manifest.dsh = { cli: dshCli, version: v.version, ok: v.ok }
    } catch (e) {
      manifest.dsh = { cli: dshCli, error: String((e && e.message) || e) }
    }
  }
  try {
    const g = spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' })
    if (g.status === 0) manifest.gitHead = (g.stdout || '').trim()
  } catch {}
  if (note) manifest.note = note
  write('manifest.json', manifest)

  // 脱敏环境：只记关键路径与布尔，不 dump 全环境（避免密钥）
  write('env.json', {
    DSH_CLI: dshCli || process.env.DSH_CLI || null,
    DSH_E2E_HOME: process.env.DSH_E2E_HOME || null,
    cwd: process.cwd(),
  })

  if (plugin) {
    const pj = join(resolve(plugin), 'package.json')
    if (existsSync(pj)) {
      try {
        write('plugin.package.json', JSON.parse(readFileSync(pj, 'utf8')))
      } catch {
        write('plugin.package.json', readFileSync(pj, 'utf8'))
      }
    }
  }

  if (profileDir) {
    try {
      write('profile-checks.json', runFileChecks(resolve(profileDir), { plugin: null }))
    } catch (e) {
      write('profile-checks.json', { error: String((e && e.message) || e) })
    }
  }

  if (logs && existsSync(logs)) {
    const names = ['summary.json', 'events.json']
    let found = 0
    for (const n of names) {
      const p = join(resolve(logs), n)
      if (existsSync(p)) {
        try {
          write('logs-' + n, JSON.parse(readFileSync(p, 'utf8')))
        } catch {
          write('logs-' + n, readFileSync(p, 'utf8'))
        }
        found++
      }
    }
    if (!found) write('logs-README.txt', '未找到 summary.json/events.json（该目录可能不是 e2e 产物）')
  }

  write('README.txt', 'DSH 复现包（dsh-plugin-repro 生成）：含版本/环境（已脱敏）/插件 package.json/诊断/可选日志；不含密钥。请附到 issue。')
  return { dir, files }
}
