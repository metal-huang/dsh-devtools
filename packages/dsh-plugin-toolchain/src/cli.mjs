// 统一 CLI：聚合 diagnose / publish-check / audit / compat / preflight / repro / init / tiers / matrix / skill。
import { fingerprint } from 'dsh-plugin-compat'
import { collectRepro } from 'dsh-plugin-repro'
import { resolveExistingDshCli } from './async-proc.mjs'
import { applyTierBootstrap } from './bootstrap.mjs'
import {
  TOOLCHAIN_LAYERS,
  TOOLCHAIN_PACKAGES,
  TOOLCHAIN_TIERS,
  formatPackageMatrix,
  formatTiersSummary,
} from './catalog.mjs'
import { installBundledSkill, readBundledSkill } from './skill-provider.mjs'
import {
  handleCreateCommand,
  handleGraduateCommand,
  handleVerifyCommand,
} from './cli-workflows.mjs'
import { runAuditPackage, runCompat, runDiagnose, runPreflight, runPublishCheck } from './tools.mjs'

export const CLI_CANONICAL_COMMANDS = Object.freeze([
  'create',
  'graduate',
  'init',
  'verify',
  'diagnose',
  'publish-check',
  'audit',
  'compat',
  'preflight',
  'tiers',
  'matrix',
  'skill',
])

export const USAGE = [
  'Usage: dsh-plugin-toolchain <command> [options]',
  '',
  'Commands:',
  '  create <name> [--dir <dir>] [--template <host-tool|ui-panel|fullstack>] [--profile <minimal|e2e>] [--dry-run] [--force] [--json]',
  '      Create a new DSH 0.3 engineering-ready plugin repository (with plugin-specific unit tests & pre-rendered client).',
  '  graduate [--list | <prototypeId> --name <pkg> --dir <dest>] [--workspace <dir>] [--profile <minimal|e2e>] [--dry-run] [--force] [--json]',
  '      Discover or losslessly graduate a DSH Create Mode prototype (.dsh-created-plugins/<id>) into a standalone repository.',
  '  init [--dir <targetRepo>] --profile <minimal|e2e> [--dry-run] [--force] [--json]',
  '      Non-destructively bootstrap minimal (pure Node) or e2e (browser + bench) devDependencies & scripts.',
  '  verify [--dir <dir>] [--unit] [--load] [--e2e] [--plan] [--dsh <cli>] [--timeout-ms <ms>] [--json]',
  '      Run V0 static checks by default, or opt into V1 unit tests, V2 isolated load probe, or V3 E2E in a one-shot worker.',
  '  diagnose [--profile-dir <dir>] [--plugin <pkg>] [--dsh <cli>] [--dump] [--json]',
  '      Diagnose why a plugin installed in a DSH profile is not taking effect.',
  '  publish-check [--dir <dir>] [--pack] [--json]',
  '      Validate npm publish, DSH bundle contracts, and offline security checks (--pack runs npm pack --dry-run).',
  '  audit [<npm-spec> | --dir <dir>] [--deps-tree] [--registry <url>] [--timeout-ms <ms>] [--json]',
  '      Zero-execution security & publish audit for a remote npm package or local plugin directory.',
  '  compat [--mode <manifest|runtime|fingerprint>] [--dir <pluginDir>] [--dsh <cli>] [--profile <name>] [--json]',
  '      Inspect a plugin manifest, probe DSH runtime version/capabilities, or capture a profile fingerprint.',
  '  preflight [--dir <dir>] [--json]',
  '      Check target node_modules for cross-OS native dependency mismatches.',
  '  tiers [--json]',
  '      Show the 3 installation tiers (host / minimal / e2e) and their package sets.',
  '  matrix [--json]   (alias: list)',
  '      Show the 4-layer architecture and all 14 packages in the dsh-plugin-toolchain ecosystem.',
  '  skill [print | install --dir <dir> [--force] [--json]]   (aliases: print-skill, install-skill)',
  '      Print the bundled SKILL.md or install it into a local agent skills directory.',
  '  repro [--out <dir>] [--plugin <dir>] [--profile-dir <dir>] [--dsh <cli>] [--logs <dir>] [--note <text>] [--json]',
  '      Collect a redacted bug-report reproduction bundle.',
  '  help | --help | -h',
  '      Show this help message.',
].join('\n')

function consumeOptionToken(token, argv, nextIdx, { valSet, boolSet, values, flags }) {
  const eqIdx = token.indexOf('=')
  const name = eqIdx >= 0 ? token.slice(0, eqIdx) : token
  if (boolSet.has(name)) {
    if (eqIdx >= 0) throw new Error(`Flag ${name} does not accept a value`)
    flags[name.replace(/^--/, '')] = true
    return nextIdx
  }
  if (!valSet.has(name)) throw new Error(`Unknown option: ${name}`)
  const hasInline = eqIdx >= 0
  const rawVal = hasInline ? token.slice(eqIdx + 1) : argv[nextIdx]
  if (rawVal === undefined || (!hasInline && rawVal.startsWith('-'))) {
    throw new Error(`Option ${name} requires a value`)
  }
  values[name.replace(/^--/, '')] = rawVal
  return hasInline ? nextIdx : nextIdx + 1
}

function parseOptions(argv, { valueFlags = [], boolFlags = [], allowPositionals = 0 } = {}) {
  const values = {}
  const flags = {}
  const positionals = []
  const valSet = new Set(valueFlags)
  const boolSet = new Set(boolFlags)
  let i = 0
  while (i < argv.length) {
    const token = argv[i]
    i += 1
    if (!token.startsWith('-')) {
      if (positionals.length >= allowPositionals) {
        throw new Error(`Unexpected positional argument: ${token}`)
      }
      positionals.push(token)
      continue
    }
    i = consumeOptionToken(token, argv, i, { valSet, boolSet, values, flags })
  }
  return { values, flags, positionals }
}

function formatCheckLines(checks) {
  return checks.map((c) => {
    const mark = c.status === 'ok' ? '✓' : c.status === 'warn' ? '⚠' : '✗'
    const detail = c.detail ? `  ${c.detail}` : ''
    const fix = c.fix ? `   -> ${c.fix}` : ''
    return `  ${mark} ${c.name}${detail}${fix}`
  })
}

function emitOutput(io, data, formatHuman, asJson) {
  io.stdout(asJson ? JSON.stringify(data, null, 2) : formatHuman(data))
}

function handleMatrix(rest, io) {
  const { flags } = parseOptions(rest, { boolFlags: ['--json'] })
  emitOutput(
    io,
    { count: TOOLCHAIN_PACKAGES.length, layers: TOOLCHAIN_LAYERS, packages: TOOLCHAIN_PACKAGES },
    () => formatPackageMatrix(TOOLCHAIN_PACKAGES),
    flags.json,
  )
  return 0
}

function handleTiers(rest, io) {
  const { flags } = parseOptions(rest, { boolFlags: ['--json'] })
  emitOutput(
    io,
    { tiers: TOOLCHAIN_TIERS, layers: TOOLCHAIN_LAYERS },
    () => formatTiersSummary(TOOLCHAIN_TIERS),
    flags.json,
  )
  return 0
}

function formatBootstrapHuman(res) {
  const modeTag = res.dryRun ? '[dry-run]' : '[applied]'
  const lines = [`init (${res.profile}) ${modeTag}: ${res.resolvedDir}`]
  const addedDeps = Object.entries(res.addedDevDependencies)
  const skippedDeps = Object.keys(res.skippedDevDependencies)
  const addedScripts = Object.keys(res.addedScripts)
  lines.push(
    `  devDependencies added (${addedDeps.length}): ${addedDeps.map(([k, v]) => `${k}@${v}`).join(', ') || '(none)'}`,
  )
  if (skippedDeps.length)
    lines.push(`  devDependencies preserved (${skippedDeps.length}): ${skippedDeps.join(', ')}`)
  lines.push(`  scripts added (${addedScripts.length}): ${addedScripts.join(', ') || '(none)'}`)
  if (res.filesToCreate.length) {
    lines.push(`  files created: ${res.filesToCreate.map((f) => f.path).join(', ')}`)
  }
  if (res.skippedFiles.length) {
    lines.push(`  files preserved: ${res.skippedFiles.map((f) => f.path).join(', ')}`)
  }
  lines.push('  next steps:')
  for (const step of res.nextSteps) lines.push(`    ${step}`)
  return lines.join('\n')
}

function handleInit(rest, io) {
  const { values, flags } = parseOptions(rest, {
    valueFlags: ['--dir', '--profile'],
    boolFlags: ['--dry-run', '--force', '--json'],
  })
  const res = applyTierBootstrap({
    dir: values.dir,
    profile: values.profile || 'minimal',
    dryRun: Boolean(flags['dry-run']),
    force: Boolean(flags.force),
    baseCwd: process.cwd(),
  })
  emitOutput(io, res, formatBootstrapHuman, flags.json)
  return 0
}

async function handleDiagnose(rest, io) {
  const { values, flags } = parseOptions(rest, {
    valueFlags: ['--profile-dir', '--plugin', '--dsh'],
    boolFlags: ['--dump', '--json'],
  })
  const res = await runDiagnose({
    profileDir: values['profile-dir'] ?? process.cwd(),
    plugin: values.plugin || null,
    dshCli: values.dsh || null,
    dump: Boolean(flags.dump),
    baseCwd: process.cwd(),
  })
  emitOutput(
    io,
    res,
    (r) =>
      [
        `diagnose: profile=${r.resolvedDir}${r.plugin ? `  plugin=${r.plugin}` : ''}`,
        ...(r.dshVersion ? [`diagnose: dsh=${r.dshVersion}`] : []),
        ...formatCheckLines(r.checks),
        ...(r.dumpStatus !== 'not_requested'
          ? [`  dumpStatus=${r.dumpStatus}${r.dumpReason ? ` (${r.dumpReason})` : ''}`]
          : []),
        `=== ${r.ok ? 'OK' : `FAIL (${r.issueCount} issue(s))`} ===`,
      ].join('\n'),
    flags.json,
  )
  return res.ok ? 0 : 1
}

function handlePublishCheck(rest, io) {
  const { values, flags } = parseOptions(rest, {
    valueFlags: ['--dir'],
    boolFlags: ['--pack', '--json'],
  })
  const res = runPublishCheck({
    dir: values.dir,
    pack: Boolean(flags.pack),
    baseCwd: process.cwd(),
  })
  emitOutput(
    io,
    res,
    (r) =>
      [
        `publish-check (${r.mode}): ${r.resolvedDir}`,
        ...formatCheckLines(r.checks),
        ...(r.security
          ? [`  security: risk=${r.security.risk}, findings=${r.security.findingCount}`]
          : []),
        ...(r.packSkippedNote ? [`  note: ${r.packSkippedNote}`] : []),
        `=== ${r.ok ? 'PASS' : `FAIL (${r.errorCount} error(s))`}${r.warningCount ? `  ⚠ ${r.warningCount}` : ''} ===`,
      ].join('\n'),
    flags.json,
  )
  return res.ok ? 0 : 1
}

function formatAuditHuman(r) {
  const lines = [
    r.summary,
    `  files=${r.fileCount}  unpackedBytes=${r.unpackedBytes}  nativeBinaries=${r.nativeBinaries.length} (disguised=${r.disguisedBinaries.length})  wasm=${r.wasmFiles.length}`,
  ]
  if (r.transitiveInstallScripts) {
    const t = r.transitiveInstallScripts
    lines.push(
      `  transitiveInstallScripts: checked=${t.checkedCount} hits=${t.hitCount} errors=${t.errorCount} truncated=${t.truncated} complete=${t.complete}`,
    )
  }
  for (const f of r.findings) lines.push(`  [${f.severity}] ${f.code} (${f.path}): ${f.detail}`)
  for (const e of r.publishCheck.errors) lines.push(`  ✗ publish: ${e}`)
  return lines.join('\n')
}

async function handleAudit(rest, io) {
  const { values, flags, positionals } = parseOptions(rest, {
    valueFlags: ['--dir', '--registry', '--timeout-ms'],
    boolFlags: ['--deps-tree', '--json'],
    allowPositionals: 1,
  })
  const timeoutMs = values['timeout-ms'] !== undefined ? Number(values['timeout-ms']) : undefined
  const res = await runAuditPackage({
    packageSpec: positionals[0],
    dir: values.dir,
    depsTree: Boolean(flags['deps-tree']),
    registry: values.registry,
    timeoutMs,
    baseCwd: process.cwd(),
  })
  emitOutput(io, res, formatAuditHuman, flags.json)
  return res.ok ? 0 : 1
}

function handleFingerprintCompat(values, flags, io) {
  const cliInfo = resolveExistingDshCli(values.dsh || null)
  if (!cliInfo.found || !cliInfo.cli) {
    const res = {
      ok: false,
      mode: 'fingerprint',
      verdict: 'UNAVAILABLE',
      summary: 'Compat (fingerprint): UNAVAILABLE — dsh CLI not found',
      dshCli: cliInfo.cli,
      signature: null,
    }
    emitOutput(io, res, (r) => r.summary, flags.json)
    return 1
  }
  const fp = fingerprint({ dshCli: cliInfo.cli, profile: values.profile || 'web' })
  const ok = Boolean(fp.versionOk && fp.capabilities?.dumpConfig?.supported)
  const res = {
    ok,
    mode: 'fingerprint',
    verdict: ok ? 'OK' : 'UNKNOWN',
    summary: `Compat (fingerprint): ${ok ? 'OK' : 'UNKNOWN'} version=${fp.version || '-'} signature=${fp.signature || '-'}`,
    ...fp,
  }
  emitOutput(io, res, (r) => r.summary, flags.json)
  return ok ? 0 : 1
}

async function handleCompat(rest, io) {
  const { values, flags } = parseOptions(rest, {
    valueFlags: ['--mode', '--dir', '--dsh', '--profile'],
    boolFlags: ['--json'],
  })
  const mode = values.mode || 'manifest'
  const allowedModes = ['manifest', 'runtime', 'fingerprint']
  if (!allowedModes.includes(mode)) {
    throw new Error(`Invalid --mode "${mode}" (expected: ${allowedModes.join(', ')})`)
  }
  if (mode === 'fingerprint') return handleFingerprintCompat(values, flags, io)
  const res = await runCompat({
    mode,
    dir: values.dir,
    dshCli: values.dsh || null,
    baseCwd: process.cwd(),
  })
  emitOutput(
    io,
    res,
    (r) => {
      const lines = [r.summary]
      if (r.mode === 'manifest') {
        for (const issue of r.manifest.issues) lines.push(`  ✗ ${issue}`)
      } else {
        lines.push(`  cli=${r.dshCli || '(not found)'} (${r.cliSource})`)
      }
      return lines.join('\n')
    },
    flags.json,
  )
  return res.ok ? 0 : 1
}

function handlePreflight(rest, io) {
  const { values, flags } = parseOptions(rest, {
    valueFlags: ['--dir'],
    boolFlags: ['--json'],
  })
  const res = runPreflight({ dir: values.dir, baseCwd: process.cwd() })
  emitOutput(
    io,
    res,
    (r) =>
      [
        r.summary,
        ...(r.problems.length
          ? r.problems.map((p) => `  ✗ ${p.pkg}: ${p.detail}`)
          : [
              r.checked
                ? '  ✓ no cross-OS native dependency mismatches'
                : '  ⚠ skipped (no node_modules)',
            ]),
      ].join('\n'),
    flags.json,
  )
  return res.ok ? 0 : 1
}

function handleRepro(rest, io) {
  const { values, flags } = parseOptions(rest, {
    valueFlags: ['--out', '--plugin', '--profile-dir', '--dsh', '--logs', '--note'],
    boolFlags: ['--json'],
  })
  const res = collectRepro({
    out: values.out || '.',
    plugin: values.plugin || null,
    profileDir: values['profile-dir'] || null,
    dshCli: values.dsh || null,
    logs: values.logs || null,
    note: values.note || null,
  })
  emitOutput(
    io,
    res,
    (r) => `repro bundle created: ${r.dir}\nfiles: ${r.files.join(', ')}`,
    flags.json,
  )
  return 0
}

function handlePrintSkill(rest, io) {
  parseOptions(rest)
  const skill = readBundledSkill()
  io.stdout(skill.raw.trimEnd())
  return 0
}

function handleInstallSkill(rest, io) {
  const { values, flags } = parseOptions(rest, {
    valueFlags: ['--dir'],
    boolFlags: ['--force', '--json'],
  })
  if (!values.dir) throw new Error('install-skill requires --dir <dir>')
  const res = installBundledSkill(values.dir, { force: Boolean(flags.force) })
  emitOutput(
    io,
    res,
    (r) => `installed skill "${r.name}" -> ${r.destFile} (${r.bytes} bytes)`,
    flags.json,
  )
  return 0
}

function handleSkill(rest, io) {
  if (rest.length === 0 || rest[0] === 'print') {
    return handlePrintSkill(rest[0] === 'print' ? rest.slice(1) : rest, io)
  }
  if (rest[0] === 'install') {
    return handleInstallSkill(rest.slice(1), io)
  }
  throw new Error(`Unknown skill subcommand: ${rest[0]} (expected: print, install)`)
}

const COMMANDS = {
  create: (rest, io) => handleCreateCommand(rest, io, { parseOptions, emitOutput }),
  graduate: (rest, io) => handleGraduateCommand(rest, io, { parseOptions, emitOutput }),
  verify: (rest, io) => handleVerifyCommand(rest, io, { parseOptions, emitOutput }),
  matrix: handleMatrix,
  list: handleMatrix,
  tiers: handleTiers,
  init: handleInit,
  diagnose: handleDiagnose,
  'publish-check': handlePublishCheck,
  audit: handleAudit,
  compat: handleCompat,
  preflight: handlePreflight,
  repro: handleRepro,
  skill: handleSkill,
  'print-skill': handlePrintSkill,
  'install-skill': handleInstallSkill,
}

export async function runCli(
  argv = process.argv.slice(2),
  io = { stdout: (s) => console.log(s), stderr: (s) => console.error(s) },
) {
  if (argv.length === 0 || argv.includes('--help') || argv.includes('-h') || argv[0] === 'help') {
    io.stdout(USAGE)
    return 0
  }
  const [command, ...rest] = argv
  const handler = COMMANDS[command]
  if (!handler) {
    io.stderr(`Unknown command: ${command}\n\n${USAGE}`)
    return 2
  }
  try {
    return await handler(rest, io)
  } catch (error) {
    io.stderr(`Error: ${error instanceof Error ? error.message : String(error)}`)
    return 2
  }
}
