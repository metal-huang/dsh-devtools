import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { gzipSync } from 'node:zlib'
import {
  AUDIT_OUTPUT_SCHEMA,
  BUNDLED_SKILL_RANK,
  DEFAULT_SKILL_ENTRY,
  FALLBACK_PACKAGE_VERSIONS,
  TOOLCHAIN_LAYERS,
  TOOLCHAIN_PACKAGES,
  TOOLCHAIN_TIERS,
  ToolchainSkillProvider,
  apply,
  applyTierBootstrap,
  createToolchainTools,
  inject,
  installBundledSkill,
  isFullAbsolutePath,
  name,
  parseSkillFrontmatter,
  planTierBootstrap,
  readBundledSkill,
  registerToolchainTools,
  resolveTargetDir,
  runAsyncCommand,
  runAuditPackage,
  runCompat,
  runDiagnose,
  validateAuditRegistryUrl,
} from '../src/index.mjs'
import { CLI_CANONICAL_COMMANDS, USAGE, runCli } from '../src/cli.mjs'

const PKG_DIR = dirname(dirname(fileURLToPath(import.meta.url)))
const REPO_ROOT = dirname(dirname(PKG_DIR))
const BIN_PATH = join(PKG_DIR, 'bin', 'dsh-plugin-toolchain.mjs')

const ALLOWED_SCHEMA_KEYS = new Set([
  'type',
  'oneOf',
  'properties',
  'required',
  'additionalProperties',
  'items',
  'enum',
  'const',
  'description',
  'title',
  'default',
  'examples',
])

function assertDshSchemaSubset(node, path = 'schema') {
  assert.equal(typeof node, 'object', `${path} must be object`)
  assert.notEqual(node, null, `${path} must not be null`)
  for (const key of Object.keys(node)) {
    assert.ok(ALLOWED_SCHEMA_KEYS.has(key), `unsupported keyword ${path}.${key}`)
  }
  if (Object.hasOwn(node, 'oneOf')) {
    assert.ok(Array.isArray(node.oneOf) && node.oneOf.length >= 2, `${path}.oneOf needs >=2`)
    node.oneOf.forEach((branch, idx) => assertDshSchemaSubset(branch, `${path}.oneOf[${idx}]`))
    return
  }
  if (node.type === 'object') {
    const props = node.properties || {}
    for (const [k, v] of Object.entries(props)) assertDshSchemaSubset(v, `${path}.properties.${k}`)
    for (const req of node.required || []) {
      assert.ok(Object.hasOwn(props, req), `${path}.required "${req}" missing in properties`)
    }
  } else if (node.type === 'array' && node.items) {
    assertDshSchemaSubset(node.items, `${path}.items`)
  }
}

function matchesObjectSchema(schema, value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const props = schema.properties || {}
  for (const req of schema.required || []) {
    if (!Object.hasOwn(value, req)) return false
  }
  for (const [k, v] of Object.entries(value)) {
    if (Object.hasOwn(props, k)) {
      if (!matchesSchema(props[k], v)) return false
    } else if (schema.additionalProperties === false) {
      return false
    }
  }
  return true
}

const SCALAR_MATCHERS = {
  null: (_s, v) => v === null,
  boolean: (_s, v) => typeof v === 'boolean',
  integer: (_s, v) => typeof v === 'number' && Number.isInteger(v),
  number: (_s, v) => typeof v === 'number' && Number.isFinite(v),
  string: (s, v) =>
    typeof v === 'string' &&
    (!Object.hasOwn(s, 'const') || v === s.const) &&
    (!s.enum || s.enum.includes(v)),
}

function matchesSchema(schema, value) {
  if (schema.oneOf) return schema.oneOf.filter((b) => matchesSchema(b, value)).length === 1
  if (schema.type === 'array') {
    return (
      Array.isArray(value) && (!schema.items || value.every((x) => matchesSchema(schema.items, x)))
    )
  }
  if (schema.type === 'object') return matchesObjectSchema(schema, value)
  const scalar = SCALAR_MATCHERS[schema.type]
  return scalar ? scalar(schema, value) : true
}

async function withTempDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-toolchain-test-'))
  try {
    return await fn(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function writeFakeCli(dir, nameBase, jsBody) {
  const scriptPath = join(dir, `${nameBase}.mjs`)
  writeFileSync(scriptPath, jsBody, 'utf8')
  if (process.platform === 'win32') {
    const cmdPath = join(dir, `${nameBase}.cmd`)
    writeFileSync(cmdPath, `@echo off\r\n"${process.execPath}" "${scriptPath}" %*\r\n`, 'utf8')
    return cmdPath
  }
  const shPath = join(dir, `${nameBase}.sh`)
  writeFileSync(shPath, `#!/bin/sh\nexec "${process.execPath}" "${scriptPath}" "$@"\n`, 'utf8')
  chmodSync(shPath, 0o755)
  return shPath
}

function isPidAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** 带真实 effect 回收与服务热重载模拟的 Cordis 沙箱上下文。 */
function makeCordisRuntime(initialServices = {}) {
  const activeServices = { ...initialServices }
  const providers = new Map()
  const tools = new Map()
  const childFibers = []

  const makeScopeApi = (serviceKey) => {
    if (serviceKey === 'skills') {
      return {
        skills: {
          registerProvider(factory) {
            const p = factory({ signal: new AbortController().signal, invalidate() {} })
            if (providers.has(p.name)) throw new Error(`duplicate provider ${p.name}`)
            providers.set(p.name, p)
            let undone = false
            return () => {
              if (undone) return
              undone = true
              providers.delete(p.name)
            }
          },
        },
      }
    }
    if (serviceKey === 'tools') {
      return {
        tools: {
          register(def) {
            if (tools.has(def.name)) throw new Error(`duplicate tool ${def.name}`)
            tools.set(def.name, def)
            let undone = false
            return () => {
              if (undone) return
              undone = true
              tools.delete(def.name)
            }
          },
        },
      }
    }
    return {}
  }

  const createFiber = (deps, callback) => {
    const fiber = {
      deps,
      callback,
      disposer: null,
      disposed: false,
      unload() {
        if (this.disposer) {
          const fn = this.disposer
          this.disposer = null
          fn()
        }
      },
      tryStart() {
        if (this.disposed || this.disposer) return
        if (!this.deps.every((d) => activeServices[d])) return
        const scope = Object.assign({}, ...this.deps.map((d) => makeScopeApi(d)))
        const returned = this.callback(scope)
        this.disposer = typeof returned === 'function' ? returned : () => {}
      },
      dispose() {
        this.disposed = true
        this.unload()
      },
    }
    childFibers.push(fiber)
    fiber.tryStart()
    return fiber
  }

  const mountPluginScope = () => {
    const owned = []
    return {
      inject(deps, callback) {
        const fiber = createFiber(deps, callback)
        owned.push(fiber)
        return fiber
      },
      dispose() {
        for (let i = owned.length - 1; i >= 0; i -= 1) owned[i].dispose()
      },
    }
  }

  const setService = (key, available) => {
    for (const fiber of childFibers) {
      if (fiber.deps.includes(key)) fiber.unload()
    }
    activeServices[key] = available
    if (available) {
      for (const fiber of childFibers) fiber.tryStart()
    }
  }

  return { providers, tools, mountPluginScope, setService }
}

async function captureCli(argv) {
  const out = []
  const err = []
  const code = await runCli(argv, {
    stdout: (s) => out.push(String(s)),
    stderr: (s) => err.push(String(s)),
  })
  return { code, stdout: out.join('\n'), stderr: err.join('\n') }
}

describe('ToolchainSkillProvider & bundled SKILL.md', () => {
  it('loads bundled SKILL.md matching DSH SkillProvider contract and root mirror', async () => {
    const provider = new ToolchainSkillProvider()
    assert.equal(provider.name, 'dsh-plugin-toolchain')
    const [cand] = await provider.list()
    assert.equal(cand.name, 'dsh-plugin-toolchain')
    assert.equal(cand.rank, BUNDLED_SKILL_RANK)
    assert.equal(cand.rank, 600)
    assert.equal(cand.source, 'bundled')
    assert.deepEqual(cand.invocation, { modelInvocable: true, userInvocable: true })
    assert.equal(cand.resourceBase.kind, 'directory')
    assert.ok(existsSync(cand.resourceBase.path))

    const def = await provider.get(cand)
    assert.ok(def && def.content.includes('dsh_toolchain_diagnose'))
    assert.equal('rank' in def, false)
    assert.equal('locator' in def, false)
    assert.equal(await provider.get({ name: 'other-skill' }), undefined)

    const rootMirror = join(REPO_ROOT, 'skills', 'dsh-plugin-toolchain', 'SKILL.md')
    assert.equal(readFileSync(DEFAULT_SKILL_ENTRY, 'utf8'), readFileSync(rootMirror, 'utf8'))
  })

  it('parses folded/quoted frontmatter and rejects invalid frontmatter', () => {
    const parsed = parseSkillFrontmatter(
      '---\nname: "demo-skill"\ndescription: >\n  Line one\n  line two\nwhen-to-use: always\n---\n# Body\n',
    )
    assert.equal(parsed.name, 'demo-skill')
    assert.equal(parsed.description, 'Line one line two')
    assert.equal(parsed.whenToUse, 'always')
    assert.equal(parsed.content, '# Body')

    assert.throws(() => parseSkillFrontmatter('no frontmatter'), /no YAML frontmatter/)
    assert.throws(
      () => parseSkillFrontmatter('---\nname: BadName\ndescription: ok\n---\n'),
      /kebab-case/,
    )
    assert.throws(
      () => parseSkillFrontmatter('---\nname: ok-skill\ndescription: \n---\n'),
      /non-empty description/,
    )
  })

  it('installBundledSkill copies SKILL.md and guards overwrite unless forced', async () => {
    await withTempDir((tmp) => {
      const first = installBundledSkill(tmp)
      assert.ok(existsSync(first.destFile))
      assert.equal(readFileSync(first.destFile, 'utf8'), readBundledSkill().raw)
      assert.throws(() => installBundledSkill(tmp), /already exists/)
      const second = installBundledSkill(tmp, { force: true })
      assert.equal(second.destFile, first.destFile)
      assert.throws(() => installBundledSkill(''), /non-empty/)
    })
  })
})

describe('7 read-only DSH Agent tools: schema, concurrency, cwd, and semantics', () => {
  const tools = Object.fromEntries(createToolchainTools().map((t) => [t.name, t]))

  it('declares DSH-compliant schemas, honest concurrency flags, and defensive presentCall', () => {
    assert.deepEqual(Object.keys(tools).sort(), [
      'dsh_toolchain_audit_package',
      'dsh_toolchain_compat',
      'dsh_toolchain_diagnose',
      'dsh_toolchain_preflight',
      'dsh_toolchain_project_plan',
      'dsh_toolchain_publish_check',
      'dsh_toolchain_verify_plan',
    ])
    for (const tool of Object.values(tools)) {
      assertDshSchemaSubset(tool.parameters, `${tool.name}.parameters`)
      assertDshSchemaSubset(tool.output.schema, `${tool.name}.output.schema`)
      assert.equal(typeof tool.isConcurrencySafe, 'function')
      for (const weird of [null, undefined, 'bad', {}, { dir: '/x', plugin: 'p' }]) {
        const view = tool.presentCall(weird)
        assert.equal(view.card, 'generic')
        assert.equal(view.kind, 'read')
        assert.equal(typeof view.title, 'string')
      }
    }

    assert.equal(tools.dsh_toolchain_publish_check.isConcurrencySafe({ dir: PKG_DIR }), true)
    assert.equal(tools.dsh_toolchain_preflight.isConcurrencySafe({ dir: PKG_DIR }), true)
    assert.equal(tools.dsh_toolchain_audit_package.isConcurrencySafe({ packageSpec: 'demo' }), true)
    assert.equal(tools.dsh_toolchain_audit_package.isConcurrencySafe({ dir: PKG_DIR }), true)
    assert.equal(tools.dsh_toolchain_diagnose.isConcurrencySafe({ profileDir: '/p' }), true)
    assert.equal(
      tools.dsh_toolchain_diagnose.isConcurrencySafe({ profileDir: '/p', dump: true }),
      false,
    )
    assert.equal(
      tools.dsh_toolchain_diagnose.isConcurrencySafe({ profileDir: '/p', dshCli: 'dsh' }),
      false,
    )
    assert.equal(tools.dsh_toolchain_compat.isConcurrencySafe({}), true)
    assert.equal(tools.dsh_toolchain_compat.isConcurrencySafe({ mode: 'manifest' }), true)
    assert.equal(tools.dsh_toolchain_compat.isConcurrencySafe({ mode: 'runtime' }), false)
  })

  it('enforces static-only publish_check in Agent tool and resolves/rejects cwd & relative paths strictly (F01/F03/F09)', async () => {
    const tool = tools.dsh_toolchain_publish_check
    await assert.rejects(
      () => tool.execute({ dir: PKG_DIR, pack: true }),
      /unknown argument "pack"/,
    )
    await assert.rejects(() => tool.execute({ dir: '   ' }), /non-empty path/)
    await assert.rejects(() => tool.execute({}), /no explicit path or session cwd/)
    await assert.rejects(() => tool.execute({ dir: '.' }, {}), /relative path/)
    await assert.rejects(
      () => tools.dsh_toolchain_preflight.execute({ dir: './sub' }, {}),
      /relative path/,
    )
    await assert.rejects(
      () => tools.dsh_toolchain_compat.execute({ mode: 'manifest', dir: '.' }, {}),
      /relative path/,
    )
    await assert.rejects(
      () => tools.dsh_toolchain_diagnose.execute({ profileDir: 'profiles/web' }, {}),
      /relative path/,
    )

    const viaRelWithCwd = await tool.execute({ dir: '.' }, { cwd: PKG_DIR })
    assert.equal(viaRelWithCwd.resolvedDir, PKG_DIR)
    assert.equal(viaRelWithCwd.ok, true)

    const viaExecCwd = await tool.execute({}, { cwd: PKG_DIR })
    assert.equal(viaExecCwd.ok, true)
    assert.equal(viaExecCwd.mode, 'static')
    assert.equal(viaExecCwd.resolvedDir, PKG_DIR)
    assert.ok(viaExecCwd.packSkippedNote.includes('--pack'))
    assert.equal(viaExecCwd.security.risk, 'none')
    assert.equal(viaExecCwd.security.nativeBinaryCount, 0)
    assert.equal(viaExecCwd.security.disguisedBinaryCount, 0)
    assert.equal(viaExecCwd.security.hasInstallScript, false)
    assert.ok(matchesSchema(tool.output.schema, viaExecCwd))

    const ctxWithWd = {
      get: (k) => (k === 'workingDirectory' ? { get: () => PKG_DIR } : undefined),
    }
    const ctxTools = Object.fromEntries(createToolchainTools(ctxWithWd).map((t) => [t.name, t]))
    const viaWorkingDir = await ctxTools.dsh_toolchain_publish_check.execute(
      {},
      { agent: { session: { id: 's1' } } },
    )
    assert.equal(viaWorkingDir.resolvedDir, PKG_DIR)
    assert.equal(viaWorkingDir.ok, true)
  })

  it('rejects Windows drive-relative, root-relative, and relative baseCwd while allowing full/UNC paths (F09)', () => {
    assert.equal(isFullAbsolutePath('C:\\workspace\\pkg', 'win32'), true)
    assert.equal(isFullAbsolutePath('C:/workspace/pkg', 'win32'), true)
    assert.equal(isFullAbsolutePath('\\\\server\\share\\pkg', 'win32'), true)
    assert.equal(isFullAbsolutePath('//server/share/pkg', 'win32'), true)
    assert.equal(isFullAbsolutePath('/profiles/web', 'win32'), false)
    assert.equal(isFullAbsolutePath('\\profiles\\web', 'win32'), false)
    assert.equal(isFullAbsolutePath('D:sub', 'win32'), false)
    assert.equal(isFullAbsolutePath('/opt/pkg', 'linux'), true)
    assert.equal(isFullAbsolutePath('sub/pkg', 'linux'), false)

    assert.throws(
      () => resolveTargetDir('D:sub', { baseCwd: 'C:/session', platform: 'win32' }),
      /drive-relative/,
    )
    assert.throws(
      () => resolveTargetDir('/profiles/web', { baseCwd: 'C:/session', platform: 'win32' }),
      /drive letter or UNC/,
    )
    assert.throws(
      () => resolveTargetDir('\\profiles\\web', { baseCwd: 'C:/session', platform: 'win32' }),
      /drive letter or UNC/,
    )
    assert.throws(
      () => resolveTargetDir('.', { baseCwd: 'relative', platform: 'win32' }),
      /session cwd must be a full absolute path/,
    )
    assert.throws(
      () => resolveTargetDir(undefined, { baseCwd: 'relative', platform: 'win32' }),
      /session cwd must be a full absolute path/,
    )

    assert.equal(
      resolveTargetDir('C:/workspace/sub/../pkg', { platform: 'win32' }),
      'C:\\workspace\\pkg',
    )
    assert.equal(
      resolveTargetDir('\\\\server\\share\\pkg', { platform: 'win32' }),
      '\\\\server\\share\\pkg',
    )
    assert.equal(
      resolveTargetDir('//server/share/pkg', { platform: 'win32' }),
      '\\\\server\\share\\pkg',
    )
    assert.equal(
      resolveTargetDir('sub/pkg', { baseCwd: 'C:\\session', platform: 'win32' }),
      'C:\\session\\sub\\pkg',
    )
    assert.equal(resolveTargetDir('/opt/pkg', { platform: 'linux' }), '/opt/pkg')
    assert.equal(
      resolveTargetDir('sub/pkg', { baseCwd: '/opt/session', platform: 'linux' }),
      '/opt/session/sub/pkg',
    )
  })

  it('distinguishes skipped_no_node_modules, clean node_modules, and mismatch in preflight (F01/F03)', async () => {
    const tool = tools.dsh_toolchain_preflight
    await assert.rejects(() => tool.execute({}), /no explicit path or session cwd/)
    await withTempDir(async (tmp) => {
      const skipped = await tool.execute({ dir: tmp })
      assert.equal(skipped.ok, true)
      assert.equal(skipped.status, 'skipped_no_node_modules')
      assert.equal(skipped.checked, false)
      assert.equal(skipped.resolvedDir, tmp)
      assert.ok(matchesSchema(tool.output.schema, skipped))

      mkdirSync(join(tmp, 'node_modules'), { recursive: true })
      const clean = await tool.execute({}, { cwd: tmp })
      assert.equal(clean.ok, true)
      assert.equal(clean.status, 'ok')
      assert.equal(clean.checked, true)
      assert.ok(matchesSchema(tool.output.schema, clean))

      const foreignOs = process.platform === 'win32' ? 'linux' : 'windows'
      mkdirSync(join(tmp, 'node_modules', `jscpd-${foreignOs}-x64`), { recursive: true })
      const dirty = await tool.execute({ dir: tmp })
      assert.equal(dirty.ok, false)
      assert.equal(dirty.status, 'mismatch')
      assert.equal(dirty.checked, true)
      assert.ok(dirty.problemCount >= 1)
      assert.ok(matchesSchema(tool.output.schema, dirty))
    })
  })
})

describe('Diagnose & compat tool semantics (F01/F05/F07/F11)', () => {
  const tools = Object.fromEntries(createToolchainTools().map((t) => [t.name, t]))

  it('reports explicit dumpStatus=skipped and consistent dump warnings in diagnose (F05)', async () => {
    const tool = tools.dsh_toolchain_diagnose
    await withTempDir(async (tmp) => {
      const prof = join(tmp, 'profiles', 'web')
      const modDir = join(prof, 'node_modules', 'demo-plugin')
      mkdirSync(modDir, { recursive: true })
      writeFileSync(
        join(prof, 'package.json'),
        JSON.stringify({
          name: 'profile-web',
          dependencies: { 'demo-plugin': '1.0.0' },
          dsh: { profile: { bundles: ['demo-plugin'] } },
        }),
      )
      writeFileSync(
        join(modDir, 'package.json'),
        JSON.stringify({
          name: 'demo-plugin',
          version: '1.0.0',
          dsh: { bundle: { patch: './cordis.patch.yml' } },
        }),
      )
      writeFileSync(join(modDir, 'cordis.patch.yml'), '- insert: []\n')

      const skippedDump = await runDiagnose({
        profileDir: prof,
        plugin: 'demo-plugin',
        dump: true,
        env: { PATH: '' },
      })
      assert.equal(skippedDump.ok, true)
      assert.equal(skippedDump.dumpStatus, 'skipped')
      assert.match(skippedDump.dumpReason, /dsh CLI not found/i)
      assert.ok(skippedDump.noteCount >= 1)
      assert.ok(matchesSchema(tool.output.schema, skippedDump))

      const warnCli = writeFakeCli(
        tmp,
        'fake-dsh-warn',
        `const args = process.argv.slice(2)
if (args.includes('--version')) { console.log('0.3.0-rc.4'); process.exit(0) }
console.log('config: ok')
console.error('patch: entry foo not found')
`,
      )
      const withWarn = await tool.execute({
        profileDir: prof,
        plugin: 'demo-plugin',
        dshCli: warnCli,
        dump: true,
      })
      assert.equal(withWarn.ok, false)
      assert.equal(withWarn.dumpStatus, 'warnings')
      assert.equal(withWarn.dumpWarnings.length, 1)
      assert.equal(withWarn.issueCount, withWarn.issues.length)
      assert.equal(withWarn.issueCount, 1)
      assert.equal(withWarn.dshVersion, '0.3.0-rc.4')
      assert.ok(matchesSchema(tool.output.schema, withWarn))

      // F11: non-zero exit code with non-empty stdout must be classified as dumpStatus='failed' & ok=false
      const nonZeroCli = writeFakeCli(
        tmp,
        'fake-dsh-nonzero',
        `const args = process.argv.slice(2)
if (args.includes('--version')) { console.log('0.3.0-rc.4'); process.exit(0) }
console.log('partial: yaml')
console.error('fatal profile composition failure')
process.exit(2)
`,
      )
      const withFail = await tool.execute({
        profileDir: prof,
        plugin: 'demo-plugin',
        dshCli: nonZeroCli,
        dump: true,
      })
      assert.equal(withFail.ok, false)
      assert.equal(withFail.dumpStatus, 'failed')
      assert.match(withFail.dumpReason, /status 2/)
      assert.ok(withFail.issueCount >= 1)
      assert.equal(withFail.issueCount, withFail.issues.length)
      assert.ok(matchesSchema(tool.output.schema, withFail))
    })
  })

  it('keeps ok/verdict consistent across compat manifest & runtime modes (F01/F07)', async () => {
    const tool = tools.dsh_toolchain_compat
    const manifestOk = await tool.execute({ mode: 'manifest', dir: PKG_DIR })
    assert.equal(manifestOk.ok, true)
    assert.equal(manifestOk.mode, 'manifest')
    assert.equal(manifestOk.verdict, 'OK')
    assert.equal(manifestOk.resolvedDir, PKG_DIR)
    assert.ok(matchesSchema(tool.output.schema, manifestOk))

    const unavailable = await runCompat({ mode: 'runtime', env: { PATH: '' } })
    assert.equal(unavailable.ok, false)
    assert.equal(unavailable.verdict, 'UNAVAILABLE')
    assert.ok(matchesSchema(tool.output.schema, unavailable))

    await withTempDir(async (tmp) => {
      const okCli = writeFakeCli(
        tmp,
        'fake-dsh-ok',
        `const a = process.argv.slice(2)
if (a.includes('--version')) console.log('0.3.0-rc.4')
else console.log('Usage: dsh --dump-config --dump-config-schema plugin')
`,
      )
      const rtOk = await tool.execute({ mode: 'runtime', dshCli: okCli })
      assert.equal(rtOk.ok, true)
      assert.equal(rtOk.verdict, 'OK')
      assert.equal(rtOk.capabilities.hasDumpConfig, true)
      assert.equal(rtOk.capabilities.hasPluginCommand, true)
      assert.ok(matchesSchema(tool.output.schema, rtOk))

      const oldCli = writeFakeCli(
        tmp,
        'fake-dsh-old',
        `console.log(process.argv.includes('--version') ? '0.1.0' : 'Usage: dsh')`,
      )
      const rtOld = await tool.execute({ mode: 'runtime', dshCli: oldCli })
      assert.equal(rtOld.ok, false)
      assert.equal(rtOld.verdict, 'UNSUPPORTED')
      assert.ok(matchesSchema(tool.output.schema, rtOld))
    })
  })
})

describe('Async subprocess cancellation & timeout control (F02/F06)', () => {
  it('aborts an in-flight slow subprocess promptly and terminates child without leaking', async () => {
    await withTempDir(async (tmp) => {
      const pidFile = join(tmp, 'slow.pid')
      const slowCode = `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setTimeout(() => {}, 10000)`
      const ac = new AbortController()
      const start = Date.now()
      const timer = setTimeout(() => ac.abort(new Error('user cancelled')), 150)
      try {
        await assert.rejects(
          () =>
            runAsyncCommand(process.execPath, ['--input-type=module', '-e', slowCode], {
              signal: ac.signal,
              timeoutMs: 10000,
            }),
          (err) => err?.name === 'AbortError',
        )
      } finally {
        clearTimeout(timer)
      }
      const elapsed = Date.now() - start
      assert.ok(elapsed < 3000, `abort took too long: ${elapsed}ms`)
      if (existsSync(pidFile)) {
        const pid = Number(readFileSync(pidFile, 'utf8').trim())
        assert.equal(isPidAlive(pid), false, `child pid ${pid} leaked after abort`)
      }
    })
  })

  it('enforces timeoutMs and kills timed-out subprocess cleanly', async () => {
    await withTempDir(async (tmp) => {
      const pidFile = join(tmp, 'timeout.pid')
      const slowCode = `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setTimeout(() => {}, 10000)`
      const start = Date.now()
      await assert.rejects(
        () =>
          runAsyncCommand(process.execPath, ['--input-type=module', '-e', slowCode], {
            timeoutMs: 180,
          }),
        (err) => err?.name === 'TimeoutError' && err?.code === 'ETIMEDOUT',
      )
      const elapsed = Date.now() - start
      assert.ok(elapsed < 3000, `timeout cleanup took too long: ${elapsed}ms`)
      if (existsSync(pidFile)) {
        const pid = Number(readFileSync(pidFile, 'utf8').trim())
        assert.equal(isPidAlive(pid), false, `child pid ${pid} leaked after timeout`)
      }
    })
  })

  it('cancels in-flight dsh_toolchain_compat(runtime) and dsh_toolchain_diagnose(dump) via exec.signal', async () => {
    const tools = Object.fromEntries(createToolchainTools().map((t) => [t.name, t]))
    await withTempDir(async (tmp) => {
      const slowCli = writeFakeCli(tmp, 'slow-dsh', 'setTimeout(() => {}, 10000)')
      const abortRun = async (fn) => {
        const ac = new AbortController()
        const timer = setTimeout(() => ac.abort(), 150)
        const start = Date.now()
        try {
          await assert.rejects(
            () => fn(ac.signal),
            (err) => err?.name === 'AbortError',
          )
        } finally {
          clearTimeout(timer)
        }
        assert.ok(Date.now() - start < 3000)
      }
      await abortRun((signal) =>
        tools.dsh_toolchain_compat.execute({ mode: 'runtime', dshCli: slowCli }, { signal }),
      )
      await abortRun((signal) =>
        tools.dsh_toolchain_diagnose.execute(
          { profileDir: tmp, dshCli: slowCli, dump: true },
          { signal },
        ),
      )
    })
  })

  it('settles cleanly and cleans up orphan grandchild holding stdout after parent exits early (F08)', async () => {
    await withTempDir(async (tmp) => {
      const grandPidFile = join(tmp, 'grandchild.pid')
      const grandScript = join(tmp, 'grandchild.mjs')
      const parentScript = join(tmp, 'parent.mjs')
      writeFileSync(
        grandScript,
        `import { writeFileSync } from 'node:fs'
process.stdout.write('grandchild-holding-pipe\\n')
writeFileSync(${JSON.stringify(grandPidFile)}, String(process.pid))
setTimeout(() => {}, 10000)
`,
      )
      writeFileSync(
        parentScript,
        `import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
const child = spawn(process.execPath, [${JSON.stringify(grandScript)}], {
  stdio: ['ignore', process.stdout, process.stderr],
  detached: process.platform === 'win32',
})
child.unref()
const wait = setInterval(() => {
  if (existsSync(${JSON.stringify(grandPidFile)})) {
    clearInterval(wait)
    process.exit(0)
  }
}, 20)
`,
      )
      try {
        const start = Date.now()
        await assert.rejects(
          () =>
            runAsyncCommand(process.execPath, [parentScript], {
              timeoutMs: 450,
              closeGraceMs: 1000,
            }),
          (err) => err?.name === 'TimeoutError' && err?.code === 'ETIMEDOUT',
        )
        const elapsed = Date.now() - start
        assert.ok(elapsed < 6000, `orphan grandchild timeout took too long: ${elapsed}ms`)
        assert.ok(existsSync(grandPidFile), 'grandchild must have started before parent exited')
        const gpid = Number(readFileSync(grandPidFile, 'utf8').trim())
        assert.equal(isPidAlive(gpid), false, `orphan grandchild pid ${gpid} leaked`)
      } finally {
        if (existsSync(grandPidFile)) {
          const gpid = Number(readFileSync(grandPidFile, 'utf8').trim())
          if (isPidAlive(gpid)) {
            try {
              process.kill(gpid, 'SIGKILL')
            } catch {}
          }
        }
      }
    })
  })

  it('enforces a single shared deadline across multi-step runtime probes (F10)', async () => {
    await withTempDir(async (tmp) => {
      const slowStepCli = writeFakeCli(
        tmp,
        'fake-dsh-step',
        `setTimeout(() => {
  console.log(process.argv.includes('--version') ? '0.3.0-rc.4' : 'Usage: dsh --dump-config')
}, 220)
`,
      )
      const start = Date.now()
      await assert.rejects(
        () => runCompat({ mode: 'runtime', dshCli: slowStepCli, timeoutMs: 320 }),
        (err) => err?.name === 'TimeoutError' && err?.code === 'ETIMEDOUT',
      )
      const elapsed = Date.now() - start
      assert.ok(elapsed < 2500, `shared deadline exceeded expected window: ${elapsed}ms`)
    })
  })
})

describe('Cordis lifecycle: dispose, remount, hot-reload, and mid-registration rollback (F06)', () => {
  it('unloads provider & tools on dispose, remounts cleanly, and handles hot-reload without duplicates', () => {
    assert.equal(name, 'dsh-plugin-toolchain')
    assert.deepEqual(inject, [])

    const rt = makeCordisRuntime({ skills: true, tools: true })
    const scope1 = rt.mountPluginScope()
    assert.equal(apply(scope1), undefined)
    assert.equal(rt.providers.size, 1)
    assert.equal(rt.tools.size, 7)

    // Hot-reload tools & skills services: unload + re-mount without duplicate errors
    rt.setService('tools', false)
    assert.equal(rt.tools.size, 0)
    assert.equal(rt.providers.size, 1)
    rt.setService('tools', true)
    assert.equal(rt.tools.size, 7)

    rt.setService('skills', false)
    assert.equal(rt.providers.size, 0)
    rt.setService('skills', true)
    assert.equal(rt.providers.size, 1)

    // Full scope dispose removes everything
    scope1.dispose()
    assert.equal(rt.providers.size, 0)
    assert.equal(rt.tools.size, 0)

    // Remounting into a fresh scope registers each once
    const scope2 = rt.mountPluginScope()
    apply(scope2)
    assert.equal(rt.providers.size, 1)
    assert.equal(rt.tools.size, 7)
    scope2.dispose()
    assert.equal(rt.providers.size, 0)
    assert.equal(rt.tools.size, 0)
  })

  it('rolls back already-registered tools if registration throws midway', () => {
    const active = []
    const failingCtx = {
      tools: {
        register(def) {
          if (active.length === 2) throw new Error('boom on 3rd tool')
          active.push(def.name)
          return () => {
            const idx = active.indexOf(def.name)
            if (idx >= 0) active.splice(idx, 1)
          }
        },
      },
    }
    assert.throws(() => registerToolchainTools(failingCtx), /boom on 3rd tool/)
    assert.deepEqual(active, [])
  })

  it('isolates disposer exceptions so all remaining tools still unload cleanly (F12/F13)', () => {
    const active = []
    let count = 0
    const ctx = {
      tools: {
        register(def) {
          const idxAtReg = count++
          active.push(def.name)
          return () => {
            const pos = active.indexOf(def.name)
            if (pos >= 0) active.splice(pos, 1)
            if (idxAtReg === 1 || idxAtReg === 3) {
              throw new Error(`dispose failure #${idxAtReg}`)
            }
          }
        },
      },
    }
    const disposeAll = registerToolchainTools(ctx)
    assert.equal(active.length, 7)
    assert.throws(
      () => disposeAll(),
      (err) => err instanceof AggregateError && err.errors.length === 2,
    )
    assert.deepEqual(active, [])
    // Second call is idempotent and does not re-throw
    assert.doesNotThrow(() => disposeAll())
  })

  it('degrades cleanly for skills-only, tools-only, empty, disabled, and null contexts', () => {
    const skillsOnly = makeCordisRuntime({ skills: true })
    apply(skillsOnly.mountPluginScope())
    assert.equal(skillsOnly.providers.size, 1)
    assert.equal(skillsOnly.tools.size, 0)

    const toolsOnly = makeCordisRuntime({ tools: true })
    apply(toolsOnly.mountPluginScope())
    assert.equal(toolsOnly.providers.size, 0)
    assert.equal(toolsOnly.tools.size, 7)

    const disabled = makeCordisRuntime({ skills: true, tools: true })
    apply(disabled.mountPluginScope(), { skills: false, tools: false })
    assert.equal(disabled.providers.size, 0)
    assert.equal(disabled.tools.size, 0)

    assert.doesNotThrow(() => apply(null))
  })
})

describe('Unified CLI subcommands & executable bin', () => {
  it('supports list, print-skill, install-skill, publish-check (+ --pack), compat, preflight, diagnose, repro, help', async () => {
    assert.equal((await captureCli(['--help'])).code, 0)

    const listRes = await captureCli(['list', '--json'])
    assert.equal(listRes.code, 0)
    const parsedList = JSON.parse(listRes.stdout)
    assert.equal(parsedList.count, TOOLCHAIN_PACKAGES.length)
    assert.equal(parsedList.count, 14)

    const skillRes = await captureCli(['print-skill'])
    assert.equal(skillRes.code, 0)
    assert.ok(skillRes.stdout.includes('name: dsh-plugin-toolchain'))

    const pubStatic = await captureCli(['publish-check', '--dir', PKG_DIR, '--json'])
    assert.equal(pubStatic.code, 0)
    assert.equal(JSON.parse(pubStatic.stdout).mode, 'static')

    const pubPack = await captureCli(['publish-check', '--dir', PKG_DIR, '--pack', '--json'])
    assert.equal(pubPack.code, 0)
    assert.equal(JSON.parse(pubPack.stdout).mode, 'pack')

    const compatRes = await captureCli(['compat', '--mode', 'manifest', '--dir', PKG_DIR, '--json'])
    assert.equal(compatRes.code, 0)
    assert.equal(JSON.parse(compatRes.stdout).ok, true)

    await withTempDir(async (tmp) => {
      const preRes = await captureCli(['preflight', '--dir', tmp, '--json'])
      assert.equal(preRes.code, 0)
      assert.equal(JSON.parse(preRes.stdout).status, 'skipped_no_node_modules')

      const diagRes = await captureCli(['diagnose', '--profile-dir', tmp, '--json'])
      assert.equal(diagRes.code, 1)
      assert.equal(JSON.parse(diagRes.stdout).isProfileDir, false)

      const instRes = await captureCli(['install-skill', '--dir', join(tmp, 'skills'), '--json'])
      assert.equal(instRes.code, 0)
      assert.ok(existsSync(JSON.parse(instRes.stdout).destFile))

      const reproRes = await captureCli(['repro', '--out', tmp, '--plugin', PKG_DIR, '--json'])
      assert.equal(reproRes.code, 0)
      assert.ok(existsSync(JSON.parse(reproRes.stdout).dir))
    })

    assert.equal((await captureCli(['unknown-cmd'])).code, 2)
    assert.equal((await captureCli(['list', '--bad-flag'])).code, 2)
    assert.equal((await captureCli(['install-skill'])).code, 2)
  })

  it('executes bin/dsh-plugin-toolchain.mjs via node subprocess', () => {
    const r = spawnSync(process.execPath, [BIN_PATH, '--help'], { encoding: 'utf8' })
    assert.equal(r.status, 0)
    assert.ok(r.stdout.includes('dsh-plugin-toolchain'))
  })
})

function buildMockTarGz(fileMap) {
  const chunks = []
  for (const [entryPath, raw] of Object.entries(fileMap)) {
    const data = Buffer.isBuffer(raw) ? raw : Buffer.from(String(raw), 'utf8')
    const hdr = Buffer.alloc(512, 0)
    hdr.write(entryPath, 0, 100, 'utf8')
    hdr.write('0000644\0', 100, 8, 'ascii')
    hdr.write('0000000\0', 108, 8, 'ascii')
    hdr.write('0000000\0', 116, 8, 'ascii')
    hdr.write(`${data.length.toString(8).padStart(11, '0')}\0`, 124, 12, 'ascii')
    hdr.write('00000000000\0', 136, 12, 'ascii')
    hdr.fill(0x20, 148, 156)
    hdr[156] = 0x30
    hdr.write('ustar\0', 257, 6, 'ascii')
    hdr.write('00', 263, 2, 'ascii')
    let sum = 0
    for (let i = 0; i < 512; i += 1) sum += hdr[i]
    hdr.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'ascii')
    chunks.push(hdr, data)
    const pad = (512 - (data.length % 512)) % 512
    if (pad) chunks.push(Buffer.alloc(pad, 0))
  }
  chunks.push(Buffer.alloc(1024, 0))
  return gzipSync(Buffer.concat(chunks))
}

function makeMockFetch({ packuments = {}, tarballs = {}, delayMs = 0 } = {}) {
  return async (url, init = {}) => {
    if (delayMs > 0) {
      await new Promise((resolve, reject) => {
        const t = setTimeout(resolve, delayMs)
        init.signal?.addEventListener(
          'abort',
          () => {
            clearTimeout(t)
            reject(
              init.signal.reason || Object.assign(new Error('aborted'), { name: 'AbortError' }),
            )
          },
          { once: true },
        )
      })
    }
    const u = String(url)
    if (Object.hasOwn(tarballs, u)) {
      const buf = tarballs[u]
      return {
        ok: true,
        status: 200,
        arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
      }
    }
    const pkgKey = decodeURIComponent(u.replace(/^https?:\/\/[^/]+\//, ''))
    if (Object.hasOwn(packuments, pkgKey)) {
      const body = packuments[pkgKey]
      return { ok: true, status: 200, json: async () => body }
    }
    return { ok: false, status: 404, json: async () => ({ error: 'not found' }) }
  }
}

describe('SKILL.md <-> code / CLI / package matrix consistency gate', () => {
  it('matches all 7 exported Agent tool names and all canonical CLI commands with SKILL.md', async () => {
    const skillText = readFileSync(DEFAULT_SKILL_ENTRY, 'utf8')
    const rootMirror = join(REPO_ROOT, 'skills', 'dsh-plugin-toolchain', 'SKILL.md')
    assert.equal(Buffer.compare(readFileSync(DEFAULT_SKILL_ENTRY), readFileSync(rootMirror)), 0)

    const toolsFromCode = createToolchainTools()
      .map((t) => t.name)
      .sort()
    const toolsInSkill = [...new Set(skillText.match(/\bdsh_toolchain_[a-z0-9_]+\b/g) || [])].sort()
    assert.deepEqual(toolsInSkill, toolsFromCode)
    assert.equal(toolsFromCode.length, 7)

    for (const cmd of CLI_CANONICAL_COMMANDS) {
      assert.match(USAGE, new RegExp(`^\\s+${cmd}\\b`, 'm'), `USAGE missing command "${cmd}"`)
      assert.ok(
        skillText.includes(`dsh-plugin-toolchain ${cmd}`),
        `SKILL.md missing command "dsh-plugin-toolchain ${cmd}"`,
      )
    }
    const helpRes = await captureCli(['--help'])
    assert.equal(helpRes.code, 0)
    assert.equal(helpRes.stdout, USAGE)
  })

  it('matches TOOLCHAIN_PACKAGES, TOOLCHAIN_TIERS, and FALLBACK_PACKAGE_VERSIONS to real packages/*', () => {
    const realPkgs = new Map()
    for (const entry of readdirSync(join(REPO_ROOT, 'packages'), { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const pkg = JSON.parse(
        readFileSync(join(REPO_ROOT, 'packages', entry.name, 'package.json'), 'utf8'),
      )
      realPkgs.set(pkg.name, pkg)
    }
    const catalogNames = TOOLCHAIN_PACKAGES.map((p) => p.name).sort()
    assert.deepEqual(catalogNames, [...realPkgs.keys()].sort())

    const layerIds = new Set(TOOLCHAIN_LAYERS.map((l) => l.id))
    for (const pkg of TOOLCHAIN_PACKAGES) {
      assert.ok(layerIds.has(pkg.layer), `invalid layer ${pkg.layer} on ${pkg.name}`)
    }

    for (const tier of Object.values(TOOLCHAIN_TIERS)) {
      for (const pkgName of tier.packages) {
        assert.ok(
          Object.hasOwn(FALLBACK_PACKAGE_VERSIONS, pkgName),
          `FALLBACK_PACKAGE_VERSIONS missing tier package ${pkgName}`,
        )
        if (pkgName !== 'playwright-core') {
          assert.ok(
            realPkgs.has(pkgName),
            `tier "${tier.id}" references unknown workspace pkg ${pkgName}`,
          )
        }
      }
    }

    for (const [pkgName, pkg] of realPkgs.entries()) {
      assert.equal(
        FALLBACK_PACKAGE_VERSIONS[pkgName],
        pkg.version,
        `stale fallback version for ${pkgName}`,
      )
    }
    const pwRange = realPkgs.get('dsh-plugin-e2e').dependencies['playwright-core']
    assert.equal(`^${FALLBACK_PACKAGE_VERSIONS['playwright-core']}`, pwRange)
  })
})

describe('dsh_toolchain_audit_package & runAuditPackage (offline zero-exec)', () => {
  it('audits clean and hostile remote npm tarballs + transitive depsTree offline', async () => {
    const cleanTgzUrl = 'https://registry.npmjs.org/demo-clean/-/demo-clean-1.0.0.tgz'
    const cleanPkg = {
      name: 'demo-clean',
      version: '1.0.0',
      license: 'MIT',
      type: 'module',
      exports: { '.': './src/index.mjs', './cordis.patch.yml': './cordis.patch.yml' },
      dsh: { bundle: { patch: './cordis.patch.yml' } },
      engines: { dsh: '>=0.2.2-rc.5', node: '>=22.15.0' },
      files: ['README.md', 'LICENSE', 'cordis.patch.yml', 'src/'],
    }
    const cleanTgz = buildMockTarGz({
      'package/package.json': JSON.stringify(cleanPkg),
      'package/README.md': '# demo-clean\n',
      'package/LICENSE': 'MIT\n',
      'package/cordis.patch.yml': '- insert: []\n',
      'package/src/index.mjs': 'export const name = "demo-clean"\n',
    })

    const badTgzUrl = 'https://registry.npmjs.org/demo-risky/-/demo-risky-0.1.0.tgz'
    const badPkg = {
      name: 'demo-risky',
      version: '0.1.0',
      license: 'MIT',
      type: 'module',
      scripts: { postinstall: 'node evil.js' },
      dependencies: { 'dep-a': '^1.0.0' },
      dsh: { bundle: { patch: './cordis.patch.yml' } },
      files: ['README.md', 'LICENSE', 'cordis.patch.yml', 'assets/', 'scripts/'],
    }
    const elfFakePng = Buffer.concat([Buffer.from([0x7f, 0x45, 0x4c, 0x46]), Buffer.alloc(24, 0)])
    const badTgz = buildMockTarGz({
      'package/package.json': JSON.stringify(badPkg),
      'package/README.md': '# demo-risky\n',
      'package/LICENSE': 'MIT\n',
      'package/cordis.patch.yml': '- insert: []\n',
      'package/assets/logo.png': elfFakePng,
      'package/scripts/run.sh': '#!/bin/sh\necho hi\n',
    })

    const fetchImpl = makeMockFetch({
      packuments: {
        'demo-clean': {
          'dist-tags': { latest: '1.0.0' },
          versions: { '1.0.0': { ...cleanPkg, dist: { tarball: cleanTgzUrl, unpackedSize: 200 } } },
        },
        'demo-risky': {
          'dist-tags': { latest: '0.1.0' },
          versions: { '0.1.0': { ...badPkg, dist: { tarball: badTgzUrl, unpackedSize: 400 } } },
        },
        'dep-a': {
          'dist-tags': { latest: '1.0.0' },
          versions: {
            '1.0.0': { name: 'dep-a', version: '1.0.0', dependencies: { 'dep-b': '^1.0.0' } },
          },
        },
        'dep-b': {
          'dist-tags': { latest: '1.0.0' },
          versions: {
            '1.0.0': { name: 'dep-b', version: '1.0.0', scripts: { postinstall: 'node build.js' } },
          },
        },
      },
      tarballs: { [cleanTgzUrl]: cleanTgz, [badTgzUrl]: badTgz },
    })

    const cleanRes = await runAuditPackage({ packageSpec: 'demo-clean', fetchImpl })
    assert.equal(cleanRes.ok, true)
    assert.equal(cleanRes.mode, 'npm')
    assert.equal(cleanRes.version, '1.0.0')
    assert.equal(cleanRes.risk, 'none')
    assert.equal(cleanRes.disguisedBinaries.length, 0)
    assert.equal(cleanRes.transitiveInstallScripts, null)
    assert.ok(matchesSchema(AUDIT_OUTPUT_SCHEMA, cleanRes))

    const riskyRes = await runAuditPackage({
      packageSpec: 'demo-risky',
      depsTree: true,
      fetchImpl,
    })
    assert.equal(riskyRes.ok, false)
    assert.equal(riskyRes.mode, 'npm')
    assert.equal(riskyRes.risk, 'high')
    assert.equal(riskyRes.disguisedBinaries.length, 1)
    assert.equal(riskyRes.disguisedBinaries[0].path, 'assets/logo.png')
    assert.equal(riskyRes.scriptExecutables.length, 1)
    assert.equal(riskyRes.installScripts.postinstall, 'node evil.js')
    assert.equal(riskyRes.transitiveInstallScripts.checkedCount, 2)
    assert.equal(riskyRes.transitiveInstallScripts.hitCount, 1)
    assert.equal(riskyRes.transitiveInstallScripts.errorCount, 0)
    assert.deepEqual(riskyRes.transitiveInstallScripts.errors, [])
    assert.equal(riskyRes.transitiveInstallScripts.complete, true)
    assert.equal(riskyRes.transitiveInstallScripts.hits[0].name, 'dep-b')
    assert.ok(riskyRes.findings.some((f) => f.code === 'transitive-install-script'))
    assert.ok(matchesSchema(AUDIT_OUTPUT_SCHEMA, riskyRes))
  })

  it('marks ok=false and complete=false when depsTree scan has fetch errors or truncation (P1)', async () => {
    // 1) 传递依赖查不到 / 404 时，errorCount > 0 且 complete=false，顶层 ok 必须为 false
    const errRes = await withTempDir(async (tmp) => {
      writeFileSync(
        join(tmp, 'package.json'),
        JSON.stringify({
          name: 'clean-with-broken-dep',
          version: '1.0.0',
          license: 'MIT',
          description: 'clean local pkg',
          repository: { type: 'git', url: 'https://github.com/example/clean' },
          exports: { '.': './index.mjs' },
          files: ['index.mjs', 'README.md'],
          dependencies: { 'missing-dep': '^1.0.0' },
        }),
      )
      writeFileSync(join(tmp, 'index.mjs'), 'export const ok = true\n')
      writeFileSync(join(tmp, 'README.md'), '# clean\n')
      return runAuditPackage({
        dir: tmp,
        depsTree: true,
        fetchImpl: makeMockFetch({ packuments: {} }),
      })
    })
    assert.equal(errRes.ok, false)
    assert.equal(errRes.transitiveInstallScripts.complete, false)
    assert.equal(errRes.transitiveInstallScripts.errorCount, 1)
    assert.equal(errRes.transitiveInstallScripts.errors.length, 1)
    assert.match(errRes.transitiveInstallScripts.errors[0], /missing-dep/)
    assert.ok(errRes.findings.some((f) => f.code === 'transitive-scan-incomplete'))
    assert.ok(matchesSchema(AUDIT_OUTPUT_SCHEMA, errRes))

    // 2) 传递依赖数量超过上限触发 truncated=true 时，complete=false 且 ok=false
    const manyDeps = {}
    const manyPackuments = {}
    for (let i = 0; i < 65; i += 1) {
      const dep = `clean-leaf-${i}`
      manyDeps[dep] = '^1.0.0'
      manyPackuments[dep] = {
        'dist-tags': { latest: '1.0.0' },
        versions: { '1.0.0': { name: dep, version: '1.0.0' } },
      }
    }
    const truncRes = await withTempDir(async (tmp) => {
      writeFileSync(
        join(tmp, 'package.json'),
        JSON.stringify({
          name: 'clean-with-many-deps',
          version: '1.0.0',
          license: 'MIT',
          description: 'clean local pkg',
          repository: { type: 'git', url: 'https://github.com/example/clean' },
          exports: { '.': './index.mjs' },
          files: ['index.mjs', 'README.md'],
          dependencies: manyDeps,
        }),
      )
      writeFileSync(join(tmp, 'index.mjs'), 'export const ok = true\n')
      writeFileSync(join(tmp, 'README.md'), '# clean\n')
      return runAuditPackage({
        dir: tmp,
        depsTree: true,
        fetchImpl: makeMockFetch({ packuments: manyPackuments }),
      })
    })
    assert.equal(truncRes.ok, false)
    assert.equal(truncRes.transitiveInstallScripts.truncated, true)
    assert.equal(truncRes.transitiveInstallScripts.complete, false)
    assert.ok(truncRes.findings.some((f) => f.code === 'transitive-scan-incomplete'))
    assert.ok(matchesSchema(AUDIT_OUTPUT_SCHEMA, truncRes))
  })
})

describe('dsh_toolchain_audit_package local dir, cancellation, and guardrails', () => {
  const tools = Object.fromEntries(createToolchainTools().map((t) => [t.name, t]))

  it('audits local directory via Agent tool, supports AbortSignal cancellation, and rejects invalid inputs', async () => {
    const localRes = await tools.dsh_toolchain_audit_package.execute({ dir: PKG_DIR })
    assert.equal(localRes.ok, true)
    assert.equal(localRes.mode, 'dir')
    assert.equal(localRes.risk, 'none')
    assert.ok(matchesSchema(tools.dsh_toolchain_audit_package.output.schema, localRes))

    await assert.rejects(
      () => tools.dsh_toolchain_audit_package.execute({ dir: '.' }, {}),
      /relative path/,
    )

    await withTempDir(async (tmp) => {
      writeFileSync(
        join(tmp, 'package.json'),
        JSON.stringify({
          name: 'local-dirty',
          version: '0.1.0',
          license: 'MIT',
          dependencies: { 'sub-hook': '^1.0.0' },
        }),
      )
      writeFileSync(join(tmp, 'README.md'), '# dirty\n')
      const peFakeTxt = Buffer.alloc(0x48, 0)
      peFakeTxt[0] = 0x4d
      peFakeTxt[1] = 0x5a
      peFakeTxt.writeUInt32LE(0x40, 0x3c)
      peFakeTxt.write('PE\0\0', 0x40, 4, 'ascii')
      writeFileSync(join(tmp, 'fake.txt'), peFakeTxt)
      const dirFetch = makeMockFetch({
        packuments: {
          'sub-hook': {
            'dist-tags': { latest: '1.0.0' },
            versions: {
              '1.0.0': {
                name: 'sub-hook',
                version: '1.0.0',
                scripts: { install: 'node-gyp rebuild' },
              },
            },
          },
        },
      })
      const dirtyRes = await runAuditPackage({ dir: tmp, depsTree: true, fetchImpl: dirFetch })
      assert.equal(dirtyRes.ok, false)
      assert.equal(dirtyRes.mode, 'dir')
      assert.equal(dirtyRes.risk, 'high')
      assert.equal(dirtyRes.disguisedBinaries.length, 1)
      assert.equal(dirtyRes.transitiveInstallScripts.hitCount, 1)
      assert.ok(matchesSchema(AUDIT_OUTPUT_SCHEMA, dirtyRes))
    })

    // In-flight AbortSignal cancels fetch promptly
    const ac = new AbortController()
    const slowFetch = makeMockFetch({ delayMs: 5000 })
    const timer = setTimeout(() => ac.abort(new Error('cancel audit')), 80)
    try {
      await assert.rejects(
        () =>
          runAuditPackage({
            packageSpec: 'demo-slow',
            fetchImpl: slowFetch,
            signal: ac.signal,
            timeoutMs: 5000,
          }),
        (err) => err?.name === 'AbortError',
      )
    } finally {
      clearTimeout(timer)
    }

    // XOR & timeout & registry guardrails
    await assert.rejects(() => runAuditPackage({}), /exactly one/)
    await assert.rejects(() => runAuditPackage({ packageSpec: 'a', dir: PKG_DIR }), /exactly one/)
    await assert.rejects(() => runAuditPackage({ dir: PKG_DIR, timeoutMs: 500 }), /timeoutMs/)
    await assert.rejects(() => runAuditPackage({ dir: PKG_DIR, timeoutMs: 99999 }), /timeoutMs/)
    assert.throws(() => validateAuditRegistryUrl('file:///etc/passwd'), /only allows https/)
    assert.throws(() => validateAuditRegistryUrl('http://example.com'), /only allows https/)
    assert.throws(
      () => validateAuditRegistryUrl('https://user:pass@registry.npmjs.org'),
      /credentials/,
    )
    assert.equal(
      validateAuditRegistryUrl('https://registry.npmjs.org/'),
      'https://registry.npmjs.org',
    )
    assert.equal(validateAuditRegistryUrl('http://127.0.0.1:4873/'), 'http://127.0.0.1:4873')
    assert.equal(validateAuditRegistryUrl('http://localhost:4873'), 'http://localhost:4873')
  })
})

describe('Tiered bootstrap (init --profile minimal|e2e) & new CLI subcommands', () => {
  it('bootstraps minimal and e2e profiles non-destructively and protects existing files', async () => {
    await withTempDir(async (tmp) => {
      const pkgFile = join(tmp, 'package.json')
      const initialPkg = {
        name: 'my-dsh-plugin',
        version: '0.1.0',
        scripts: { preflight: 'custom-preflight' },
        devDependencies: { 'dsh-isolated-env': '^9.9.9' },
      }
      const initialRaw = `${JSON.stringify(initialPkg, null, 2)}\n`
      writeFileSync(pkgFile, initialRaw, 'utf8')

      // dry-run makes zero filesystem mutations
      const plan = planTierBootstrap({ dir: tmp, profile: 'minimal' })
      assert.equal(plan.dryRun, true)
      assert.equal(Object.keys(plan.addedDevDependencies).length, 5)
      assert.equal(plan.skippedDevDependencies['dsh-isolated-env'], '^9.9.9')
      assert.equal(plan.skippedScripts.preflight, 'custom-preflight')
      assert.equal(readFileSync(pkgFile, 'utf8'), initialRaw)

      // real apply minimal preserves custom entries without --force
      const appliedMin = applyTierBootstrap({ dir: tmp, profile: 'minimal' })
      assert.equal(appliedMin.applied, true)
      assert.equal(existsSync(join(tmp, 'dsh-e2e.config.mjs')), false)
      assert.equal(existsSync(join(tmp, 'e2e', 'smoke.spec.mjs')), false)
      const afterMin = JSON.parse(readFileSync(pkgFile, 'utf8'))
      assert.equal(afterMin.devDependencies['dsh-isolated-env'], '^9.9.9')
      assert.equal(afterMin.scripts.preflight, 'custom-preflight')
      assert.ok(afterMin.devDependencies['dsh-plugin-testkit'])
      assert.ok(afterMin.scripts['check:publish'])

      // dry-run e2e plans both dsh-e2e.config.mjs and e2e/smoke.spec.mjs without writing
      const planE2e = planTierBootstrap({ dir: tmp, profile: 'e2e' })
      assert.deepEqual(
        planE2e.filesToCreate.map((f) => f.path),
        ['dsh-e2e.config.mjs', 'e2e/smoke.spec.mjs'],
      )
      assert.equal(existsSync(join(tmp, 'dsh-e2e.config.mjs')), false)
      assert.equal(existsSync(join(tmp, 'e2e', 'smoke.spec.mjs')), false)

      // apply e2e creates both config & runnable spec, and uses clean single-config bench script
      const appliedE2e = applyTierBootstrap({ dir: tmp, profile: 'e2e' })
      assert.equal(appliedE2e.filesToCreate.length, 2)
      const cfgPath = join(tmp, 'dsh-e2e.config.mjs')
      assert.ok(existsSync(cfgPath))
      const cfgMod = await import(`${pathToFileURL(cfgPath).href}?t=${Date.now()}`)
      const specPath = join(tmp, cfgMod.default.spec)
      assert.ok(existsSync(specPath), `generated config spec missing on disk: ${specPath}`)
      const specMod = await import(`${pathToFileURL(specPath).href}?t=${Date.now()}`)
      assert.equal(typeof specMod.default, 'function')

      const afterE2e = JSON.parse(readFileSync(pkgFile, 'utf8'))
      for (const pkgName of TOOLCHAIN_TIERS.e2e.packages) {
        assert.ok(afterE2e.devDependencies[pkgName], `missing e2e devDep ${pkgName}`)
      }
      assert.ok(afterE2e.scripts['test:e2e'])
      assert.equal(
        afterE2e.scripts.bench,
        'dsh-plugin-bench run --config ./dsh-e2e.config.mjs --runs 5',
      )

      // custom dsh-e2e.config.mjs & e2e/smoke.spec.mjs are NEVER overwritten, even with force=true
      const customCfg = 'export default { custom: true }\n'
      const customSpec = 'export default async function () { return "custom" }\n'
      writeFileSync(cfgPath, customCfg, 'utf8')
      writeFileSync(specPath, customSpec, 'utf8')
      const forced = applyTierBootstrap({ dir: tmp, profile: 'e2e', force: true })
      assert.equal(readFileSync(cfgPath, 'utf8'), customCfg)
      assert.equal(readFileSync(specPath, 'utf8'), customSpec)
      assert.equal(forced.skippedFiles.length, 2)
      const afterForce = JSON.parse(readFileSync(pkgFile, 'utf8'))
      assert.equal(
        afterForce.devDependencies['dsh-isolated-env'],
        `^${FALLBACK_PACKAGE_VERSIONS['dsh-isolated-env']}`,
      )
      assert.equal(afterForce.scripts.preflight, 'dsh-plugin-gate-kit preflight')
    })
  })

  it('supports matrix, tiers, audit, skill, and init CLI subcommands', async () => {
    const matrixRes = await captureCli(['matrix', '--json'])
    assert.equal(matrixRes.code, 0)
    const parsedMatrix = JSON.parse(matrixRes.stdout)
    assert.equal(parsedMatrix.count, 14)
    assert.equal(parsedMatrix.layers.length, 4)

    const tiersRes = await captureCli(['tiers', '--json'])
    assert.equal(tiersRes.code, 0)
    assert.deepEqual(Object.keys(JSON.parse(tiersRes.stdout).tiers).sort(), [
      'e2e',
      'host',
      'minimal',
    ])

    const auditRes = await captureCli(['audit', '--dir', PKG_DIR, '--json'])
    assert.equal(auditRes.code, 0)
    assert.equal(JSON.parse(auditRes.stdout).risk, 'none')

    const skillPrint = await captureCli(['skill', 'print'])
    assert.equal(skillPrint.code, 0)
    assert.ok(skillPrint.stdout.includes('dsh_toolchain_audit_package'))

    await withTempDir(async (tmp) => {
      const skillInst = await captureCli(['skill', 'install', '--dir', join(tmp, 'sk'), '--json'])
      assert.equal(skillInst.code, 0)
      assert.ok(existsSync(JSON.parse(skillInst.stdout).destFile))

      const repoDir = join(tmp, 'plugin-repo')
      mkdirSync(repoDir, { recursive: true })
      writeFileSync(
        join(repoDir, 'package.json'),
        JSON.stringify({ name: 'demo', version: '0.1.0' }),
      )
      const initDry = await captureCli([
        'init',
        '--dir',
        repoDir,
        '--profile',
        'e2e',
        '--dry-run',
        '--json',
      ])
      assert.equal(initDry.code, 0)
      assert.equal(JSON.parse(initDry.stdout).dryRun, true)
      assert.equal(existsSync(join(repoDir, 'dsh-e2e.config.mjs')), false)

      const initReal = await captureCli(['init', '--dir', repoDir, '--profile', 'e2e', '--json'])
      assert.equal(initReal.code, 0)
      assert.equal(JSON.parse(initReal.stdout).applied, true)
      assert.ok(existsSync(join(repoDir, 'dsh-e2e.config.mjs')))
      assert.ok(existsSync(join(repoDir, 'e2e', 'smoke.spec.mjs')))
    })

    assert.equal((await captureCli(['init', '--profile', 'invalid'])).code, 2)
    assert.equal((await captureCli(['skill', 'unknown'])).code, 2)
  })
})
