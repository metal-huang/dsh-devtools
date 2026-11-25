// dsh-plugin-repro：把一个"可复现现场"打包成一个文件夹，附到 issue 用。
// 只收版本/环境（脱敏）/插件 package.json/诊断结果/可选 e2e 日志——**不采集密钥**，输出前统一递归脱敏。
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { runFileChecks, detectVersion } from 'dsh-plugin-compat'

const SECRET_KEY = /(token|secret|password|passwd|api[-_]?key|authorization|credential|bearer)/i

function redactString(s) {
  let out = String(s)
  out = out.replace(/([?&]token=)[^&\s"']+/gi, '$1***')
  out = out.replace(/\bsk-[A-Za-z0-9]{6,}\b/g, 'sk-***')
  out = out.replace(/(bearer\s+)[A-Za-z0-9._-]{8,}/gi, '$1***')
  out = out.replace(/((?:token|secret|password|apiKey|api_key|authorization)\s*["']?\s*[:=]\s*["']?)[^"'\s,}]+/gi, '$1***')
  return out
}

/** 递归脱敏：密钥类 key 值置 ***，字符串按 token/sk-/bearer 等模式替换。 */
export function redact(value) {
  if (typeof value === 'string') return redactString(value)
  if (Array.isArray(value)) return value.map(redact)
  if (value && typeof value === 'object') {
    const o = {}
    for (const k of Object.keys(value)) o[k] = SECRET_KEY.test(k) ? '***' : redact(value[k])
    return o
  }
  return value
}

export function collectRepro({ out = '.', plugin = null, profileDir = null, dshCli = null, logs = null, note = null } = {}) {
  const ts = new Date().toISOString().replace(/[:.]/g, '-')
  const dir = resolve(out, 'dsh-repro-' + ts)
  mkdirSync(dir, { recursive: true })
  const files = []
  const write = (name, data) => {
    const body = typeof data === 'string' ? redactString(data) : JSON.stringify(redact(data), null, 2)
    writeFileSync(join(dir, name), body)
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
    // gitHead 取**被复现对象**所在仓库的 HEAD（有插件则用插件目录，否则当前目录）
    const gitCwd = plugin ? resolve(plugin) : process.cwd()
    const g = spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', cwd: gitCwd })
    if (g.status === 0) manifest.gitHead = (g.stdout || '').trim()
  } catch {}
  if (note) manifest.note = note
  write('manifest.json', manifest)

  // 脱敏环境：只记关键路径，不 dump 全环境（避免密钥）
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

  write('README.txt', 'DSH 复现包（dsh-plugin-repro 生成）：含版本/环境（脱敏）/插件 package.json/诊断/可选日志；输出前已递归脱敏 token/secret 等，不含密钥。请附到 issue。')
  return { dir, files }
}
