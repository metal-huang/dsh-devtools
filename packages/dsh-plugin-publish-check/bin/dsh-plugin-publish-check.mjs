#!/usr/bin/env node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  DEFAULT_NPM_REGISTRY,
  auditNpmPackage,
  checkPublish,
  inspectTransitiveInstallScripts,
} from '../src/index.mjs'

const USAGE = [
  '用法:',
  '  dsh-plugin-publish-check check --dir <pluginDir> [--json] [--pack]',
  '  dsh-plugin-publish-check audit <npm-spec | --dir <dir>> [--deps-tree] [--json] [--registry <url>]',
].join('\n')

const args = process.argv.slice(2)
if (args.includes('--help') || args.includes('-h')) {
  console.log(USAGE)
  process.exit(0)
}

function getOpt(list, name, fallback) {
  const eq = list.find((a) => a.startsWith('--' + name + '='))
  if (eq !== undefined) return eq.slice(name.length + 3)
  const i = list.indexOf('--' + name)
  return i >= 0 ? list[i + 1] : fallback
}

function findPositional(list) {
  const valueFlags = new Set(['--dir', '--registry'])
  for (let i = 1; i < list.length; i += 1) {
    const cur = list[i]
    if (valueFlags.has(cur)) {
      i += 1
      continue
    }
    if (cur.startsWith('-')) continue
    return cur
  }
  return null
}

function printCheckReport(r) {
  console.log('release check: ' + r.dir)
  for (const c of r.checks) {
    const mark = c.status === 'ok' ? '✓' : c.status === 'warn' ? '⚠' : '✗'
    console.log(
      '  ' +
        mark +
        ' ' +
        c.name +
        (c.detail ? '  ' + c.detail : '') +
        (c.fix ? '   → ' + c.fix : ''),
    )
  }
  const errSummary = r.errors.length ? '✗ ' + r.errors.length + ' 错误' : '✓ 通过'
  const warnSummary = r.warnings.length ? '  ⚠ ' + r.warnings.length + ' 警告' : ''
  console.log('\n=== ' + errSummary + warnSummary + ' ===')
}

function printAuditReport(label, publish, security, transitive) {
  console.log('offline audit: ' + label)
  for (const c of publish.checks) {
    const mark = c.status === 'ok' ? '✓' : c.status === 'warn' ? '⚠' : '✗'
    console.log('  ' + mark + ' ' + c.name + (c.detail ? '  ' + c.detail : ''))
  }
  if (security) {
    console.log(
      `  security: risk=${security.risk} binaries=${security.nativeBinaries.length} wasm=${security.wasmFiles.length} scripts=${security.scriptExecutables.length} installHooks=${Object.keys(security.installScripts).length} unpacked=${security.unpackedBytes}B`,
    )
  }
  if (transitive) {
    console.log(
      `  deps-tree: scanned=${transitive.scannedCount} hits=${transitive.hits.length}${transitive.truncated ? ' (truncated)' : ''}`,
    )
    for (const h of transitive.hits) {
      const names = Object.keys(h.scripts).join(',') || (h.implicitGyp ? 'binding.gyp' : 'install')
      console.log(
        `    ⚠ ${h.name}@${h.version} (depth=${h.depth}, ${names}) via ${h.path.join(' -> ')}`,
      )
    }
  }
}

async function runAudit() {
  const hasDirFlag = args.includes('--dir') || args.some((a) => a.startsWith('--dir='))
  const dir = hasDirFlag ? getOpt(args, 'dir', undefined) : null
  const spec = findPositional(args)
  const asJson = args.includes('--json')
  const checkDepsTree = args.includes('--deps-tree')
  const registryUrl = getOpt(args, 'registry', DEFAULT_NPM_REGISTRY)

  if (hasDirFlag && (dir === undefined || String(dir).startsWith('-'))) {
    console.error('--dir 缺值\n' + USAGE)
    process.exit(2)
  }
  if (!hasDirFlag && !spec) {
    console.error('audit 需要 <npm-spec> 或 --dir <dir>\n' + USAGE)
    process.exit(2)
  }

  let report
  if (hasDirFlag) {
    const publish = checkPublish(dir, { pack: false, security: true, isExtractedTarball: false })
    let transitive = null
    if (checkDepsTree) {
      let pkg = null
      try {
        pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
      } catch {}
      if (pkg) transitive = await inspectTransitiveInstallScripts(pkg, { registryUrl })
    }
    report = {
      mode: 'dir',
      dir,
      publish,
      security: publish.security,
      transitiveInstallScripts: transitive,
    }
  } else {
    const remote = await auditNpmPackage(spec, { registryUrl, checkDepsTree })
    report = { mode: 'npm', ...remote }
  }

  if (asJson) {
    console.log(JSON.stringify(report, null, 2))
  } else {
    const label = report.mode === 'dir' ? report.dir : `${report.name}@${report.version}`
    printAuditReport(label, report.publish, report.security, report.transitiveInstallScripts)
  }
  const hasErr = report.publish.errors.length > 0
  process.exit(hasErr ? 1 : 0)
}

const sub = args[0] && !args[0].startsWith('--') ? args[0] : null
if (sub === 'check') {
  const dir = getOpt(args, 'dir', '.')
  if (dir === undefined || String(dir).startsWith('-')) {
    console.error('--dir 缺值\n' + USAGE)
    process.exit(2)
  }
  const r = checkPublish(dir, { pack: args.includes('--pack') })
  if (args.includes('--json')) console.log(JSON.stringify(r, null, 2))
  else printCheckReport(r)
  process.exit(r.errors.length ? 1 : 0)
} else if (sub === 'audit') {
  try {
    await runAudit()
  } catch (err) {
    console.error('audit 失败: ' + String((err && err.message) || err))
    process.exit(1)
  }
} else {
  console.error(USAGE)
  process.exit(2)
}
