// 架构/依赖门禁：内部依赖必须无环，且只能是基线里登记过的边（新增耦合要 --seed 显式登记）。
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { heading, ROOT } from './lib.mjs'

const BASELINE = join(ROOT, 'gate', 'deps_baseline.json')

/** 纯函数：给 [{name,deps}] 求内部边与环（便于自测，不读盘）。 */
export function analyze(pkgs) {
  const names = new Set(pkgs.map((p) => p.name))
  const edges = []
  for (const p of pkgs)
    for (const d of p.deps || []) if (names.has(d)) edges.push(`${p.name} -> ${d}`)
  const adj = new Map()
  for (const e of edges) {
    const [a, b] = e.split(' -> ')
    if (!adj.has(a)) adj.set(a, [])
    adj.get(a).push(b)
  }
  const state = new Map()
  let cycle = null
  const dfs = (n, stack) => {
    state.set(n, 1)
    for (const m of adj.get(n) || []) {
      if (state.get(m) === 1) {
        cycle = [...stack, n, m]
        return true
      }
      if (!state.get(m) && dfs(m, [...stack, n])) return true
    }
    state.set(n, 2)
    return false
  }
  for (const p of pkgs) if (!state.get(p.name) && dfs(p.name, [])) break
  return { edges, cycle }
}

function loadPackages() {
  const base = join(ROOT, 'packages')
  const pkgs = []
  for (const d of readdirSync(base, { withFileTypes: true })) {
    if (!d.isDirectory()) continue
    const pj = JSON.parse(readFileSync(join(base, d.name, 'package.json'), 'utf8'))
    const deps = Object.keys(pj.dependencies || {}).filter((n) => n.startsWith('dsh-'))
    pkgs.push({ name: pj.name, deps })
  }
  return pkgs
}

const SEED = process.argv.includes('--seed')
const { edges, cycle } = analyze(loadPackages())

heading('dependencies')
console.log(`  edges=${edges.length}`)
for (const e of edges) console.log('    ' + e)

if (SEED) {
  writeFileSync(BASELINE, JSON.stringify({ edges: [...edges].sort() }, null, 2) + '\n')
  console.log('  seeded baseline')
  process.exit(0)
}

const baseline = existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, 'utf8')) : { edges: [] }
const allowed = new Set(baseline.edges || [])
const errors = []
if (cycle) errors.push('检测到循环依赖: ' + cycle.join(' -> '))
for (const e of edges) {
  if (!allowed.has(e))
    errors.push('未登记的依赖边（新增耦合需 `pnpm run deps:check -- --seed` 显式登记）: ' + e)
}

if (errors.length > 0) {
  console.error('\n依赖门禁失败：')
  for (const x of errors) console.error('  - ' + x)
  process.exit(1)
}
console.log('  ok（无环，全部为已登记边）')
