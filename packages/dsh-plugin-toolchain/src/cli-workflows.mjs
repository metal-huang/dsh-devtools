// CLI 工程化工作流子命令：`create`、`graduate`、`verify`。
import { applyCreate } from './project/create.mjs'
import { applyGraduate, listCreatedPrototypes } from './project/graduate.mjs'
import { runVerify } from './verify/coordinator.mjs'

function appendPlanFooter(lines, r) {
  for (const w of r.warnings || []) lines.push(`  ! ${w.detail}`)
  for (const c of r.conflicts || []) lines.push(`  ✗ conflict ${c.path}: ${c.reason}`)
  lines.push('  next steps:')
  for (const s of r.nextSteps || []) lines.push(`    ${s}`)
  return lines.join('\n')
}

function formatCreateHuman(r) {
  const tag = r.dryRun ? '[dry-run]' : '[created]'
  const lines = [
    `create (${r.template}/${r.profile}) ${tag}: ${r.packageName} -> ${r.target}`,
    `  bundleId=${r.bundleId}  files=${r.files.length}  devDependencies=${r.dependencies.length}`,
  ]
  return appendPlanFooter(lines, r)
}

function formatGraduateListHuman(listing) {
  const lines = [`prototypes under ${listing.prototypesRoot} (${listing.prototypes.length}):`]
  if (listing.prototypes.length === 0) {
    lines.push('  (none found)')
    return lines.join('\n')
  }
  for (const p of listing.prototypes) {
    lines.push(
      `  - ${p.id}  pkg=${p.packageName || '-'}  valid=${p.valid}  client=${p.hasClientEntry}  sourceComplete=${p.sourceComplete}`,
    )
  }
  return lines.join('\n')
}

function formatGraduateHuman(r) {
  const tag = r.dryRun ? '[dry-run]' : '[graduated]'
  const lines = [
    `graduate (${r.profile}) ${tag}`,
    `  source:  ${r.source}`,
    `  target:  ${r.target}`,
    `  package: ${r.oldPackageName || '(unknown)'} -> ${r.packageName}`,
    `  files:   ${r.files.length}  rowIdMap=${Object.keys(r.rowIdMap || {}).length}  unresolvedRefs=${(r.unresolvedReferences || []).length}`,
    `  safety:  originalPrototypePreserved=true  liveProfileUnchanged=true  publishingDisabled=true`,
  ]
  for (const u of (r.unresolvedReferences || []).slice(0, 10)) {
    lines.push(`  ! unresolved ${u.file}:${u.line} (${u.token}): ${u.snippet}`)
  }
  return appendPlanFooter(lines, r)
}

function formatVerifyPlanHuman(p) {
  const lines = [
    `verify [plan]: ${p.pluginName || p.resolvedDir}`,
    `  V0 static: ready=${p.stages.static.ready} (${p.stages.static.reason})`,
    `  V1 unit:   ready=${p.stages.unit.ready} (${p.stages.unit.reason})`,
    `  V2 load:   ready=${p.stages.load.ready} (${p.stages.load.reason})`,
    `  V3 e2e:    ready=${p.stages.e2e.ready} (${p.stages.e2e.reason})`,
    `  boundary:  ${p.isolationBoundaryNote}`,
  ]
  for (const w of p.warnings || []) lines.push(`  ! ${w}`)
  return lines.join('\n')
}

function formatVerifyRunHuman(r) {
  const lines = [`verify [${r.status}] (${r.durationMs}ms): ${r.resolvedDir}`]
  if (r.results.static) {
    const s = r.results.static
    lines.push(
      `  V0 static: ${s.status} (structure=${s.structure.status}, declaredCompat=${s.declaredCompat.status}, publish=${s.publishCheck.status}, preflight=${s.preflight.status})`,
    )
  }
  if (r.results.unit) {
    lines.push(`  V1 unit:   ${r.results.unit.status} (${r.results.unit.detail})`)
  }
  if (r.results.load) {
    const l = r.results.load
    lines.push(
      `  V2 load:   ${l.status} (runtime=${l.layers.runtime.status}, plugin=${l.layers.plugin.status}, behavior=${l.layers.behavior.status}, cleanup=${l.cleanup.status})`,
    )
    if (l.layers.plugin.error) lines.push(`    plugin error: ${l.layers.plugin.error}`)
    if (l.cleanup.status === 'failed') lines.push(`    cleanup error: ${l.cleanup.detail}`)
  }
  if (r.results.e2e) {
    lines.push(`  V3 e2e:    ${r.results.e2e.status} (${r.results.e2e.detail})`)
  }
  return lines.join('\n')
}

export function handleCreateCommand(rest, io, { parseOptions, emitOutput }) {
  const { values, flags, positionals } = parseOptions(rest, {
    valueFlags: ['--dir', '--name', '--template', '--id', '--slot', '--profile'],
    boolFlags: ['--dry-run', '--force', '--json'],
    allowPositionals: 1,
  })
  const pkgName = values.name || positionals[0]
  if (!pkgName)
    throw new Error(
      'create requires a package name: dsh-plugin-toolchain create <name> [--dir <dir>]',
    )
  const defaultDir = `./${pkgName
    .split('/')
    .pop()
    .replace(/[^a-zA-Z0-9._-]/g, '-')}`
  const res = applyCreate({
    dir: values.dir || defaultDir,
    name: pkgName,
    template: values.template || 'host-tool',
    id: values.id,
    slot: values.slot,
    profile: values.profile || 'minimal',
    dryRun: Boolean(flags['dry-run']),
    force: Boolean(flags.force),
    baseCwd: process.cwd(),
  })
  emitOutput(io, res, formatCreateHuman, flags.json)
  return res.ok ? 0 : 1
}

export function handleGraduateCommand(rest, io, { parseOptions, emitOutput }) {
  const { values, flags, positionals } = parseOptions(rest, {
    valueFlags: ['--dir', '--name', '--workspace', '--source', '--profile'],
    boolFlags: ['--list', '--dry-run', '--force', '--json'],
    allowPositionals: 1,
  })
  if (flags.list) {
    const listing = listCreatedPrototypes({
      workspaceDir: values.workspace || values.dir || process.cwd(),
      baseCwd: process.cwd(),
    })
    emitOutput(io, listing, formatGraduateListHuman, flags.json)
    return 0
  }
  const res = applyGraduate({
    prototypeId: positionals[0],
    sourceDir: values.source,
    workspaceDir: values.workspace || process.cwd(),
    targetDir: values.dir,
    name: values.name,
    profile: values.profile || 'minimal',
    dryRun: Boolean(flags['dry-run']),
    force: Boolean(flags.force),
    baseCwd: process.cwd(),
  })
  emitOutput(io, res, formatGraduateHuman, flags.json)
  return res.ok ? 0 : 1
}

export async function handleVerifyCommand(rest, io, { parseOptions, emitOutput }) {
  const { values, flags } = parseOptions(rest, {
    valueFlags: ['--dir', '--dsh', '--timeout-ms'],
    boolFlags: ['--unit', '--load', '--e2e', '--plan', '--json'],
  })
  const stages = ['static']
  if (flags.unit) stages.push('unit')
  if (flags.load) stages.push('load')
  if (flags.e2e) stages.push('e2e')
  const timeoutMs = values['timeout-ms'] !== undefined ? Number(values['timeout-ms']) : undefined
  const res = await runVerify({
    dir: values.dir,
    baseCwd: process.cwd(),
    stages,
    planOnly: Boolean(flags.plan),
    dshCli: values.dsh || null,
    timeoutMs,
  })
  emitOutput(io, res, flags.plan ? formatVerifyPlanHuman : formatVerifyRunHuman, flags.json)
  return res.ok ? 0 : 1
}
