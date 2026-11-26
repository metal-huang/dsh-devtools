// dsh-session-assert：解码 DSH 多帧 zstd 会话日志 + 结构化断言（薄封装；不重写官方 session 查询）。
import { readFileSync, statSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import * as zlib from 'node:zlib'

// Node 的 zstd API 自 v23.8.0 / v22.15.0 才有（官方文档标注）。缺失时给出可行动报错，
// 而不是在 import 期直接抛 "SyntaxError: The requested module 'node:zlib' does not provide an export"。
const zstdDecompressSync = zlib.zstdDecompressSync
if (typeof zstdDecompressSync !== 'function') {
  const msg =
    `dsh-session-assert 需要 Node 的 zstd 支持（node:zlib.zstdDecompressSync），` +
    `当前 Node ${process.versions.node} 没有该 API。请升级到 Node >= 22.15.0（或 >= 23.8.0）。`
  // 只在真正用到解码时抛，避免仅 import 断言函数也被阻断。
  globalThis.__DSH_SESSION_ASSERT_NO_ZSTD__ = msg
}

function needZstd() {
  if (typeof zstdDecompressSync === 'function') return zstdDecompressSync
  throw new Error(globalThis.__DSH_SESSION_ASSERT_NO_ZSTD__ || '当前 Node 不支持 zstd')
}

const MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])
const MAX_BYTES = 256 * 1024 * 1024

function isMagic(buf, p) {
  return (
    p + 4 <= buf.length &&
    buf[p] === 0x28 &&
    buf[p + 1] === 0xb5 &&
    buf[p + 2] === 0x2f &&
    buf[p + 3] === 0xfd
  )
}

/** 解析从 start（魔数处）开始的一个 zstd 帧的结束偏移；失败返回 -1。按帧结构 + 块长度推进，不按魔数切。 */
function frameEnd(buf, start) {
  let p = start
  if (!isMagic(buf, p)) return -1
  p += 4
  if (p >= buf.length) return -1
  const fhd = buf[p++]
  const fcsFlag = (fhd >> 6) & 0x3
  const singleSegment = (fhd >> 5) & 0x1
  const checksumFlag = (fhd >> 2) & 0x1
  const didFlag = fhd & 0x3
  if (!singleSegment) p += 1 // Window_Descriptor
  p += [0, 1, 2, 4][didFlag] // Dictionary_ID
  let fcsSize
  if (fcsFlag === 0) fcsSize = singleSegment ? 1 : 0
  else if (fcsFlag === 1) fcsSize = 2
  else if (fcsFlag === 2) fcsSize = 4
  else fcsSize = 8
  p += fcsSize
  // blocks
  for (;;) {
    if (p + 3 > buf.length) return -1
    const bh = buf[p] | (buf[p + 1] << 8) | (buf[p + 2] << 16)
    p += 3
    const last = bh & 0x1
    const btype = (bh >> 1) & 0x3
    let bsize = bh >> 3
    if (btype === 1) bsize = 1 // RLE
    p += bsize
    if (p > buf.length) return -1
    if (last) break
  }
  if (checksumFlag) p += 4
  if (p > buf.length) return -1
  return p
}

/** 解码一个包含一个或多个 zstd 帧的 Buffer（每帧按结构定位；非 zstd / 损坏则抛错）。 */
export function decodeZstdFrames(buf) {
  const out = []
  let p = 0
  while (p < buf.length) {
    if (!isMagic(buf, p)) {
      const rest = buf.subarray(p).toString('utf8')
      if (rest.trim() === '') break
      throw new Error('不是 zstd 帧（偏移 ' + p + '）')
    }
    const end = frameEnd(buf, p)
    if (end < 0) throw new Error('zstd 帧头解析失败（偏移 ' + p + '）')
    out.push(needZstd()(buf.subarray(p, end)))
    p = end
  }
  return out
}

function walkLogs(dir, acc) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) walkLogs(p, acc)
    else if (/^session.*\.(jsonl\.)?zstd$/i.test(e.name)) acc.push(p)
  }
  return acc
}

function resolveLogFile(p) {
  const st = statSync(p)
  if (!st.isDirectory()) return p
  const files = walkLogs(p, [])
  if (!files.length) throw new Error('目录内（含子目录）无 session*.zstd 会话日志: ' + p)
  // 优先 session.v4；否则按修改时间取最新（确定性，不按体积）
  files.sort((a, b) => {
    const va = /session\.v4/i.test(a) ? 1 : 0
    const vb = /session\.v4/i.test(b) ? 1 : 0
    if (va !== vb) return vb - va
    return statSync(b).mtimeMs - statSync(a).mtimeMs
  })
  return files[0]
}

/**
 * 读取并解码会话日志（文件或目录）。
 * @returns {{file:string, events:any[], text:string}}
 */
export function readSessionLog(path) {
  const file = resolveLogFile(path)
  if (statSync(file).size > MAX_BYTES) throw new Error('会话日志过大(>256MB)，拒绝载入: ' + file)
  const buf = readFileSync(file)
  if (buf.length > MAX_BYTES) throw new Error('会话日志过大(>256MB)，拒绝载入: ' + file)
  if (!buf.includes(MAGIC)) throw new Error('不是 zstd 会话日志（未找到 zstd 魔数）: ' + file)
  const text = Buffer.concat(decodeZstdFrames(buf)).toString('utf8')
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

// —— 结构化断言（只看事件 type/role 字段，不看自由文本，避免用户文本/元数据造成假通过）——
export function hasTurnEnd(events) {
  return events.some(
    (e) => e && typeof e.type === 'string' && (e.type === 'turn/end' || e.type === 'turn_end'),
  )
}
export function hasAssistant(events) {
  return events.some(
    (e) =>
      e &&
      ((typeof e.type === 'string' && /^assistant\//.test(e.type)) ||
        (e.data && e.data.role === 'assistant') ||
        e.role === 'assistant'),
  )
}
function collectStrings(v, acc) {
  if (typeof v === 'string') acc.push(v)
  else if (Array.isArray(v)) for (const x of v) collectStrings(x, acc)
  else if (v && typeof v === 'object') for (const k of Object.keys(v)) collectStrings(v[k], acc)
  return acc
}
export function assistantText(events) {
  return events
    .filter((e) => e && typeof e.type === 'string' && /^assistant\//.test(e.type))
    .map((e) => collectStrings(e, []).join(' '))
    .join('\n')
}
/** 在解码后的字符串值里查找子串（含引号/反斜杠等原文，不做 JSON 转义比较）。 */
export function containsText(events, needle) {
  const s = String(needle)
  return collectStrings(events, []).some((str) => str.includes(s))
}
