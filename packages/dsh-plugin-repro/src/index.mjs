// dsh-plugin-repro：把一个"可复现现场"打包成一个文件夹，附到 issue 用。
// 只收版本/环境（脱敏）/插件 package.json/诊断结果/可选 e2e 日志——输出前统一递归脱敏。
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { runFileChecks, detectVersion } from 'dsh-plugin-compat'

const SELF_VERSION = (() => {
  try {
    return JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version
  } catch {
    return '0.0.0'
  }
})()

// 精确匹配"密钥型"键名（避免把 tokens/maxTokens/prompt_tokens 这类计数误伤）
const SECRET_KEY =
  /^(authorization|token|access[_-]?token|refresh[_-]?token|api[_-]?key|openai[_-]?key|secret|client[_-]?secret|password|passwd|pwd|cookie|credential|private[_-]?key)$/i

function redactString(s) {
  let out = String(s)
  out = out.replace(/sk-[A-Za-z0-9_-]{4,}/gi, 'sk-***') // 含 sk-proj-*/sk-ant-*（带连字符）
  out = out.replace(/([?&]token=)[^&\s"']+/gi, '$1***')
  out = out.replace(/(\bBearer\s+)[A-Za-z0-9._~+/-]+=*/gi, '$1***')
  out = out.replace(/(\bBasic\s+)[A-Za-z0-9+/=]{8,}/gi, '$1***')
  out = out.replace(/([A-Za-z][A-Za-z0-9+.-]*:\/\/[^:/\s@]+:)[^@/\s]+@/g, '$1***@') // scheme://user:pass@
  out = out.replace(/([A-Za-z][A-Za-z0-9+.-]*:\/\/:)[^@/\s]+@/g, '$1***@') // scheme://:pass@
  out = out.replace(/(\bauthorization\s*[:=]\s*)(?!basic\b|bearer\b)[^"'\s,}]+/gi, '$1***')
  out = out.replace(
    /((?:token|secret|password|passwd|api[_-]?key|openai[_-]?key|access[_-]?token|refresh[_-]?token)\s*["']?\s*[:=]\s*["']?)[^"'\s,}]+/gi,
    '$1***',
  )
  return out
}

/** 递归脱敏：密钥型 key 值置 ***，字符串按 sk-/token=/Bearer/Basic/URL 内嵌口令 等模式替换。 */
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
    toolVersion: SELF_VERSION,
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
  // gitHead 必须取"被复现对象"所在仓库；无 --plugin 或非 git 时**不**退化到工具仓库，明确留空并注明。
  if (plugin) {
    const gitCwd = resolve(plugin)
    const g = spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', cwd: gitCwd })
    if (g.status === 0) manifest.gitHead = (g.stdout || '').trim()
    else {
      manifest.gitHead = null
      manifest.gitHeadNote = '插件目录不是 git 仓库，未采集 gitHead'
    }
  } else {
    manifest.gitHead = null
    manifest.gitHeadNote = '未提供 --plugin，未采集 gitHead（不误取工具仓库）'
  }
  if (note) manifest.note = note
  write('manifest.json', manifest)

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

  write(
    'README.txt',
    'DSH 复现包（dsh-plugin-repro 生成）：含版本/环境（脱敏）/插件 package.json/诊断/可选日志。' +
      '输出前对常见密钥形态（sk-*/?token=/Bearer/Basic/URL 内嵌口令/密钥键名）做脱敏，但属启发式，建议发布前人工复核；不主动读取 .env/credentials。',
  )
  return { dir, files }
}
