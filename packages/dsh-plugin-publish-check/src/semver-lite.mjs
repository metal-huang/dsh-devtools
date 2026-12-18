// 轻量纯 JS semver 范围解析器：用于无安装静态依赖树版本选择（零外部依赖）。

const SEMVER_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/
const PARTIAL_RE =
  /^v?(\d+|[*xX])(?:\.(\d+|[*xX])(?:\.(\d+|[*xX])(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?)?)?$/

export function parseSemver(raw) {
  const m = SEMVER_RE.exec(String(raw || '').trim())
  if (!m) return null
  return {
    raw: String(raw).trim(),
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    pre: m[4] ? m[4].split('.') : [],
  }
}

function cmpOnePreId(x, y) {
  if (x === undefined) return -1
  if (y === undefined) return 1
  const xn = /^\d+$/.test(x)
  const yn = /^\d+$/.test(y)
  if (xn && yn) return Number(x) === Number(y) ? 0 : Number(x) < Number(y) ? -1 : 1
  if (xn !== yn) return xn ? -1 : 1
  return x === y ? 0 : x < y ? -1 : 1
}

function cmpPreIds(a, b) {
  if (!a.length && !b.length) return 0
  if (!a.length) return 1
  if (!b.length) return -1
  const n = Math.max(a.length, b.length)
  for (let i = 0; i < n; i += 1) {
    const d = cmpOnePreId(a[i], b[i])
    if (d !== 0) return d
  }
  return 0
}

export function compareSemver(a, b) {
  if (a.major !== b.major) return a.major < b.major ? -1 : 1
  if (a.minor !== b.minor) return a.minor < b.minor ? -1 : 1
  if (a.patch !== b.patch) return a.patch < b.patch ? -1 : 1
  return cmpPreIds(a.pre, b.pre)
}

const isWild = (s) => s === undefined || s === '*' || s === 'x' || s === 'X'

function parsePartial(token) {
  const m = PARTIAL_RE.exec(String(token || '').trim())
  if (!m) return null
  return {
    major: isWild(m[1]) ? null : Number(m[1]),
    minor: isWild(m[2]) ? null : Number(m[2]),
    patch: isWild(m[3]) ? null : Number(m[3]),
    pre: m[4] ? m[4].split('.') : [],
  }
}

function verOf(major, minor = 0, patch = 0, pre = []) {
  return { major, minor, patch, pre }
}

function caretUpper(p) {
  if (p.major > 0) return verOf(p.major + 1, 0, 0, ['0'])
  if (p.minor === null) return verOf(1, 0, 0, ['0'])
  if (p.minor > 0) return verOf(0, p.minor + 1, 0, ['0'])
  if (p.patch === null) return verOf(0, 1, 0, ['0'])
  return verOf(0, 0, p.patch + 1, ['0'])
}

function expandCaret(p) {
  if (p.major === null) return [{ op: '>=', v: verOf(0) }]
  return [
    { op: '>=', v: verOf(p.major, p.minor ?? 0, p.patch ?? 0, p.pre) },
    { op: '<', v: caretUpper(p) },
  ]
}

function expandTilde(p) {
  if (p.major === null) return [{ op: '>=', v: verOf(0) }]
  const low = verOf(p.major, p.minor ?? 0, p.patch ?? 0, p.pre)
  const high =
    p.minor === null ? verOf(p.major + 1, 0, 0, ['0']) : verOf(p.major, p.minor + 1, 0, ['0'])
  return [
    { op: '>=', v: low },
    { op: '<', v: high },
  ]
}

function expandWildcard(p) {
  if (p.major === null) return [{ op: '>=', v: verOf(0) }]
  if (p.minor === null) {
    return [
      { op: '>=', v: verOf(p.major) },
      { op: '<', v: verOf(p.major + 1, 0, 0, ['0']) },
    ]
  }
  if (p.patch === null) {
    return [
      { op: '>=', v: verOf(p.major, p.minor) },
      { op: '<', v: verOf(p.major, p.minor + 1, 0, ['0']) },
    ]
  }
  return [{ op: '=', v: verOf(p.major, p.minor, p.patch, p.pre) }]
}

function expandOperator(op, p) {
  if (p.major === null) return op.includes('=') ? [{ op: '>=', v: verOf(0) }] : []
  if (op === '>' && p.minor === null) return [{ op: '>=', v: verOf(p.major + 1) }]
  if (op === '>' && p.patch === null) return [{ op: '>=', v: verOf(p.major, p.minor + 1) }]
  if (op === '<=' && p.minor === null) return [{ op: '<', v: verOf(p.major + 1, 0, 0, ['0']) }]
  if (op === '<=' && p.patch === null)
    return [{ op: '<', v: verOf(p.major, p.minor + 1, 0, ['0']) }]
  return [{ op, v: verOf(p.major, p.minor ?? 0, p.patch ?? 0, p.pre) }]
}

function parseToken(token) {
  const m = /^(\^|~|>=|<=|>|<|=)?(.+)$/.exec(token)
  if (!m) return null
  const op = m[1] || ''
  const p = parsePartial(m[2])
  if (!p) return null
  if (op === '^') return expandCaret(p)
  if (op === '~') return expandTilde(p)
  if (op === '' || op === '=') return expandWildcard(p)
  return expandOperator(op, p)
}

function parseComparatorSet(clause) {
  const trimmed = clause.trim()
  if (!trimmed || trimmed === '*' || trimmed === 'x' || trimmed === 'X' || trimmed === 'latest') {
    return [{ op: '>=', v: verOf(0) }]
  }
  const hyphen = /^(\S+)\s+-\s+(\S+)$/.exec(trimmed)
  if (hyphen) {
    const lo = parsePartial(hyphen[1])
    const hi = parsePartial(hyphen[2])
    if (!lo || !hi) return null
    return [...expandOperator('>=', lo), ...expandOperator('<=', hi)]
  }
  const normalized = trimmed.replace(/(>=|<=|>|<|=|\^|~)\s+/g, '$1')
  const out = []
  for (const tok of normalized.split(/\s+/)) {
    const parsed = parseToken(tok)
    if (!parsed) return null
    out.push(...parsed)
  }
  return out
}

function testComparator(v, comp) {
  const c = compareSemver(v, comp.v)
  if (comp.op === '=') return c === 0
  if (comp.op === '>') return c > 0
  if (comp.op === '>=') return c >= 0
  if (comp.op === '<') return c < 0
  if (comp.op === '<=') return c <= 0
  return false
}

function allowsPrerelease(v, comps) {
  if (!v.pre.length) return true
  return comps.some(
    (c) =>
      c.v.pre.length > 0 && c.v.major === v.major && c.v.minor === v.minor && c.v.patch === v.patch,
  )
}

export function satisfiesSemver(version, range) {
  const v = typeof version === 'string' ? parseSemver(version) : version
  if (!v) return false
  const sets = String(range || '*').split('||')
  for (const rawSet of sets) {
    const comps = parseComparatorSet(rawSet)
    if (!comps || !comps.length) continue
    if (comps.every((c) => testComparator(v, c)) && allowsPrerelease(v, comps)) return true
  }
  return false
}

function pickHighestMatching(parsed, range) {
  for (let i = parsed.length - 1; i >= 0; i -= 1) {
    if (satisfiesSemver(parsed[i], range)) return parsed[i].raw
  }
  return null
}

function fallbackLatest(trimmed, tags, parsed) {
  if (trimmed !== '' && trimmed !== '*' && trimmed !== 'latest') return null
  if (tags.latest) return tags.latest
  return parsed.length ? parsed[parsed.length - 1].raw : null
}

/** 按 dist-tag 或 semver 范围从可用版本集合选出最高匹配版本。 */
export function resolveVersionFromPackument(doc, range = 'latest') {
  const versionMap = (doc && doc.versions) || {}
  const tags = (doc && doc['dist-tags']) || {}
  const trimmed = String(range || 'latest').trim()
  const byTag = tags[trimmed]
  if (byTag && versionMap[byTag]) return byTag
  if (versionMap[trimmed]) return trimmed

  const parsed = Object.keys(versionMap).map(parseSemver).filter(Boolean).sort(compareSemver)
  return pickHighestMatching(parsed, trimmed) || fallbackLatest(trimmed, tags, parsed)
}
