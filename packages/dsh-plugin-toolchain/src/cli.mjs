// 统一 CLI：聚合 list / diagnose / publish-check / compat / preflight / repro / print-skill / install-skill。
import { collectRepro } from 'dsh-plugin-repro'
import { TOOLCHAIN_PACKAGES, formatPackageMatrix } from './catalog.mjs'
import { installBundledSkill, readBundledSkill } from './skill-provider.mjs'
import { runCompat, runDiagnose, runPreflight, runPublishCheck } from './tools.mjs'

export const USAGE = [
  'Usage: dsh-plugin-toolchain <command> [options]',
  '',
  'Commands:',
  '  list [--json]',
  '      Show all 14 packages in the dsh-plugin-toolchain ecosystem.',
  '  diagnose [--profile-dir <dir>] [--plugin <pkg>] [--dsh <cli>] [--dump] [--json]',
  '      Diagnose why a plugin installed in a DSH profile is not taking effect.',
  '  publish-check [--dir <dir>] [--pack] [--json]',
  '      Validate npm publish & DSH bundle contracts for a plugin directory.',
  '  compat [--mode <version|check|fingerprint|manifest>] [--dir <pluginDir>] [--dsh <cli>] [--profile <name>] [--json]',
  '      Probe DSH version / capability fingerprint or inspect a plugin manifest.',
  '  preflight [--dir <dir>] [--json]',
  '      Check target node_modules for cross-OS native dependency mismatches.',
  '  repro [--out <dir>] [--plugin <dir>] [--profile-dir <dir>] [--dsh <cli>] [--logs <dir>] [--note <text>] [--json]',
  '      Collect a redacted bug-report reproduction bundle.',
  '  print-skill',
  '      Print the bundled SKILL.md to stdout.',
  '  install-skill --dir <dir> [--force]',
  '      Install the bundled dsh-plugin-toolchain skill into <dir>/dsh-plugin-toolchain/SKILL.md.',
  '  help | --help | -h',
  '      Show this help message.',
].join('\n')

function parseOptions(argv, { valueFlags = [], boolFlags = [] } = {}) {
  const values = {}
  const flags = {}
  const valSet = new Set(valueFlags)
  const boolSet = new Set(boolFlags)
  let i = 0
  while (i < argv.length) {
    const token = argv[i]
    i += 1
    if (!token.startsWith('-')) throw new Error(`Unexpected positional argument: ${token}`)
    const eqIdx = token.indexOf('=')
    const name = eqIdx >= 0 ? token.slice(0, eqIdx) : token
    if (boolSet.has(name)) {
      if (eqIdx >= 0) throw new Error(`Flag ${name} does not accept a value`)
      flags[name.replace(/^--/, '')] = true
      continue
    }
    if (!valSet.has(name)) throw new Error(`Unknown option: ${name}`)
    const rawVal = eqIdx >= 0 ? token.slice(eqIdx + 1) : argv[i++]
    if (rawVal === undefined || (eqIdx < 0 && rawVal.startsWith('-'))) {
      throw new Error(`Option ${name} requires a value`)
    }
    values[name.replace(/^--/, '')] = rawVal
  }
  return { values, flags }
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

function handleList(rest, io) {
  const { flags } = parseOptions(rest, { boolFlags: ['--json'] })
  emitOutput(
    io,
    { count: TOOLCHAIN_PACKAGES.length, packages: TOOLCHAIN_PACKAGES },
    () => formatPackageMatrix(TOOLCHAIN_PACKAGES),
    flags.json,
  )
  return 0
}

function handleDiagnose(rest, io) {
  const { values, flags } = parseOptions(rest, {
    valueFlags: ['--profile-dir', '--plugin', '--dsh'],
    boolFlags: ['--dump', '--json'],
  })
  const res = runDiagnose({
    profileDir: values['profile-dir'] || process.cwd(),
    plugin: values.plugin || null,
    dshCli: values.dsh || null,
    dump: Boolean(flags.dump),
  })
  emitOutput(
    io,
    res,
    (r) =>
      [
        `diagnose: profile=${r.profileDir}${r.plugin ? `  plugin=${r.plugin}` : ''}`,
        ...(r.dshVersion ? [`diagnose: dsh=${r.dshVersion}`] : []),
        ...formatCheckLines(r.checks),
        ...r.dumpWarnings.map((w) => `  ⚠ dump: ${w}`),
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
  const res = runPublishCheck({ dir: values.dir || '.', pack: Boolean(flags.pack) })
  emitOutput(
    io,
    res,
    (r) =>
      [
        `publish-check: ${r.dir}`,
        ...formatCheckLines(r.checks),
        `=== ${r.ok ? 'PASS' : `FAIL (${r.errorCount} error(s))`}${r.warningCount ? `  ⚠ ${r.warningCount}` : ''} ===`,
      ].join('\n'),
    flags.json,
  )
  return res.ok ? 0 : 1
}

function handleCompat(rest, io) {
  const { values, flags } = parseOptions(rest, {
    valueFlags: ['--mode', '--dir', '--dsh', '--profile'],
    boolFlags: ['--json'],
  })
  const allowedModes = ['version', 'check', 'fingerprint', 'manifest']
  if (values.mode && !allowedModes.includes(values.mode)) {
    throw new Error(`Invalid --mode "${values.mode}" (expected: ${allowedModes.join(', ')})`)
  }
  const res = runCompat({
    mode: values.mode || null,
    pluginDir: values.dir || null,
    dshCli: values.dsh || null,
    profile: values.profile || 'web',
  })
  emitOutput(
    io,
    res,
    (r) => {
      const lines = [`compat (${r.mode}): ${r.ok ? 'OK' : 'FAIL'}  verdict=${r.verdict || '-'}`]
      if (r.version) lines.push(`  version: ${r.version}`)
      if (r.signature) lines.push(`  signature: ${r.signature}`)
      if (r.manifest) {
        lines.push(`  package: ${r.manifest.name || '(unnamed)'}@${r.manifest.version || '-'}`)
        for (const issue of r.manifest.issues) lines.push(`  ✗ ${issue}`)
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
  const res = runPreflight({ dir: values.dir || process.cwd() })
  emitOutput(
    io,
    res,
    (r) =>
      [
        `preflight: ${r.dir} (${r.platform})`,
        ...(r.problems.length
          ? r.problems.map((p) => `  ✗ ${p.pkg}: ${p.detail}`)
          : ['  ✓ no cross-OS native dependency mismatches']),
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

const COMMANDS = {
  list: handleList,
  diagnose: handleDiagnose,
  'publish-check': handlePublishCheck,
  compat: handleCompat,
  preflight: handlePreflight,
  repro: handleRepro,
  'print-skill': handlePrintSkill,
  'install-skill': handleInstallSkill,
}

export function runCli(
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
    return handler(rest, io)
  } catch (error) {
    io.stderr(`Error: ${error instanceof Error ? error.message : String(error)}`)
    return 2
  }
}
