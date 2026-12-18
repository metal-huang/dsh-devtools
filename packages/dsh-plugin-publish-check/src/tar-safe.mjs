// 纯 Node 安全 ustar/PAX tar.gz 解包器：零 shell 拼接，严防路径穿越、绝对路径与符号链接逃逸。
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, posix, resolve, sep } from 'node:path'
import { gunzipSync } from 'node:zlib'

const MAX_DECOMPRESSED_BYTES = 256 * 1024 * 1024
const TAR_BLOCK = 512

function readAscii(buf, start, end) {
  let stop = start
  while (stop < end && buf[stop] !== 0) stop += 1
  return buf.subarray(start, stop).toString('utf8')
}

function readTarSize(buf, start) {
  const first = buf[start]
  if (first & 0x80) {
    let val = 0
    for (let i = 1; i < 12; i += 1) val = val * 256 + buf[start + i]
    return val
  }
  const raw = readAscii(buf, start, start + 12).trim()
  return raw ? parseInt(raw, 8) : 0
}

function isZeroBlock(buf, offset) {
  for (let i = 0; i < TAR_BLOCK; i += 1) {
    if (buf[offset + i] !== 0) return false
  }
  return true
}

function parsePaxHeaders(buf) {
  const out = {}
  let pos = 0
  while (pos < buf.length) {
    const sp = buf.indexOf(0x20, pos)
    if (sp < 0) break
    const len = Number(buf.subarray(pos, sp).toString('ascii'))
    if (!Number.isFinite(len) || len <= 0 || pos + len > buf.length) break
    const rec = buf
      .subarray(sp + 1, pos + len)
      .toString('utf8')
      .replace(/\n$/, '')
    const eq = rec.indexOf('=')
    if (eq > 0) out[rec.slice(0, eq)] = rec.slice(eq + 1)
    pos += len
  }
  return out
}

function isInsideRoot(rootAbs, targetAbs) {
  const norm = (p) => (process.platform === 'win32' ? p.toLowerCase() : p)
  const r = norm(rootAbs)
  const t = norm(targetAbs)
  return t === r || t.startsWith(r.endsWith(sep) ? r : r + sep)
}

function validateTarEntryPath(rawPath, destRoot) {
  if (typeof rawPath !== 'string' || !rawPath || rawPath.includes('\0')) {
    throw new Error(`Tarball 包含非法路径: ${JSON.stringify(rawPath)}`)
  }
  const normalized = rawPath.replace(/\\/g, '/')
  if (normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) {
    throw new Error(`Tarball 绝对路径被拦截: ${rawPath}`)
  }
  const parts = normalized.split('/').filter((seg) => seg !== '' && seg !== '.')
  if (parts.some((seg) => seg === '..')) {
    throw new Error(`Tarball 路径穿越被拦截: ${rawPath}`)
  }
  const rel = parts.join('/')
  const abs = rel ? resolve(destRoot, rel) : destRoot
  if (!isInsideRoot(destRoot, abs)) {
    throw new Error(`Tarball 路径越界被拦截: ${rawPath}`)
  }
  return { rel, abs }
}

function validateLinkTarget(entryRel, linkname, typeflag, destRoot) {
  if (!linkname || linkname.includes('\0')) {
    throw new Error(`Tarball 符号链接逃逸被拦截: ${entryRel} -> ${linkname}`)
  }
  const normLink = linkname.replace(/\\/g, '/')
  if (normLink.startsWith('/') || /^[A-Za-z]:/.test(normLink)) {
    throw new Error(`Tarball 符号链接逃逸被拦截: ${entryRel} -> ${linkname}`)
  }
  const baseDir = typeflag === '1' ? '' : posix.dirname(entryRel)
  const joined = posix.normalize(baseDir === '.' || !baseDir ? normLink : `${baseDir}/${normLink}`)
  if (joined === '..' || joined.startsWith('../') || joined.startsWith('/')) {
    throw new Error(`Tarball 符号链接逃逸被拦截: ${entryRel} -> ${linkname}`)
  }
  const absTarget = resolve(destRoot, joined)
  if (!isInsideRoot(destRoot, absTarget)) {
    throw new Error(`Tarball 符号链接逃逸被拦截: ${entryRel} -> ${linkname}`)
  }
}

function applyEntryHeader(tarBuf, offset, state) {
  const name = readAscii(tarBuf, offset, offset + 100)
  const prefix = readAscii(tarBuf, offset + 345, offset + 500)
  const typeflag = String.fromCharCode(tarBuf[offset + 156] || 0x30)
  let size = readTarSize(tarBuf, offset + 124)
  let linkname = readAscii(tarBuf, offset + 157, offset + 257)
  let fullPath = prefix ? `${prefix}/${name}` : name

  if (state.nextPax) {
    fullPath = state.nextPax.path || fullPath
    linkname = state.nextPax.linkpath || linkname
    if (state.nextPax.size !== undefined) size = Number(state.nextPax.size)
    state.nextPax = null
  }
  if (state.nextLongName) {
    fullPath = state.nextLongName
    state.nextLongName = null
  }
  if (state.nextLongLink) {
    linkname = state.nextLongLink
    state.nextLongLink = null
  }
  return { fullPath, typeflag, size, linkname }
}

function handleMetaHeader(typeflag, payload, state) {
  if (typeflag === 'x') {
    state.nextPax = parsePaxHeaders(payload)
    return true
  }
  if (typeflag === 'g') return true
  if (typeflag === 'L') {
    state.nextLongName = payload.toString('utf8').replace(/\0+$/, '')
    return true
  }
  if (typeflag === 'K') {
    state.nextLongLink = payload.toString('utf8').replace(/\0+$/, '')
    return true
  }
  return false
}

function materializeEntry(entry, payload, destRoot, acc) {
  const { rel, abs } = validateTarEntryPath(entry.fullPath, destRoot)
  if (!rel) return
  if (entry.typeflag === '5') {
    mkdirSync(abs, { recursive: true })
    return
  }
  if (entry.typeflag === '1' || entry.typeflag === '2') {
    validateLinkTarget(rel, entry.linkname, entry.typeflag, destRoot)
    const kind = entry.typeflag === '2' ? 'symlink' : 'hardlink'
    acc.skippedSymlinks.push({ path: rel, target: entry.linkname, type: kind })
    return
  }
  if (entry.typeflag === '0' || entry.typeflag === '\0') {
    mkdirSync(dirname(abs), { recursive: true })
    writeFileSync(abs, payload)
    acc.extractedFiles.push(rel)
  }
}

/**
 * 将 .tgz buffer 安全解包到 destDir（零 shell 拼接）。
 * 拦截所有 `..` 路径穿越、绝对路径、盘符路径与越界软/硬链接；
 * 包内合法相对软/硬链接也不落地为 OS 符号链接，避免 TOCTOU 或 Windows 权限报错。
 */
export function extractTarballSafe(tgzBuffer, destDir) {
  const destRoot = resolve(destDir)
  mkdirSync(destRoot, { recursive: true })
  const tarBuf = gunzipSync(tgzBuffer, { maxOutputLength: MAX_DECOMPRESSED_BYTES })

  const state = { nextPax: null, nextLongName: null, nextLongLink: null }
  const acc = { extractedFiles: [], skippedSymlinks: [] }
  let offset = 0

  while (offset + TAR_BLOCK <= tarBuf.length) {
    if (isZeroBlock(tarBuf, offset)) break
    const entry = applyEntryHeader(tarBuf, offset, state)
    const dataStart = offset + TAR_BLOCK
    const dataEnd = dataStart + entry.size
    if (!Number.isFinite(entry.size) || entry.size < 0 || dataEnd > tarBuf.length) {
      throw new Error(`Tarball 条目长度异常: ${entry.fullPath} (size=${entry.size})`)
    }
    const payload = tarBuf.subarray(dataStart, dataEnd)
    offset = dataStart + Math.ceil(entry.size / TAR_BLOCK) * TAR_BLOCK
    if (!handleMetaHeader(entry.typeflag, payload, state)) {
      materializeEntry(entry, payload, destRoot, acc)
    }
  }

  return { destDir: destRoot, ...acc }
}
