// dsh-session-assert：解码 DSH 多帧 zstd 会话日志 + 简单断言（薄封装；不重写官方 session 查询）。
import { readFileSync, statSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'

const MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])

/** 按 zstd 帧魔数切帧并逐帧解压（Node 的 zstdDecompressSync 只解第一帧）。 */
export function decodeZstdFrames(buf) {
  const frames = []
  let i = 0
  while (i < buf.length) {
    const s = buf.indexOf(MAGIC, i)
    if (s < 0) break
    let e = buf.indexOf(MAGIC, s + 4)
    if (e < 0) e = buf.length
    try {
      frames.push(zstdDecompressSync(buf.subarray(s, e)))
    } catch {}
    i = e
  }
  return frames
}

function walkLogs(dir, acc) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) walkLogs(p, acc)
    else if (/\.zstd$/i.test(e.name) || /session.*\.jsonl/i.test(e.name)) acc.push(p)
  }
  return acc
}

function resolveLogFile(p) {
  const st = statSync(p)
  if (!st.isDirectory()) return p
  const files = walkLogs(p, [])
  if (!files.length) throw new Error('目录内（含子目录）无 .zstd / session 日志: ' + p)
  files.sort(
    (a, b) =>
      (b.includes('session.v4') ? 1 : 0) - (a.includes('session.v4') ? 1 : 0) || statSync(b).size - statSync(a).size,
  )
  return files[0]
}

/**
 * 读取并解码会话日志（文件或目录）。
 * @returns {{file:string, events:any[], text:string}}
 */
export function readSessionLog(path) {
  const file = resolveLogFile(path)
  const buf = readFileSync(file)
  let text
  if (buf.includes(MAGIC)) text = Buffer.concat(decodeZstdFrames(buf)).toString('utf8')
  else text = buf.toString('utf8')
  const events = []
  for (const line of text.split('\n')) {
    const t = line.trim()
    if (!t) continue
    try {
      events.push(JSON.parse(t))
    } catch {
      events.push({ raw: t })
    }
  }
  return { file, events, text }
}

export function hasTurnEnd(events) {
  return events.some((e) => /turn[\/_-]?end|"turn_end"/i.test(JSON.stringify(e)))
}
export function hasAssistant(events) {
  return events.some((e) => /"role"\s*:\s*"assistant"|assistant/i.test(JSON.stringify(e)))
}
export function assistantText(events) {
  return events
    .map((e) => JSON.stringify(e))
    .filter((s) => /assistant/i.test(s))
    .join('\n')
}
export function containsText(events, needle) {
  return JSON.stringify(events).includes(needle)
}
