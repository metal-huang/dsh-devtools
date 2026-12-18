import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  BUNDLED_SKILL_RANK,
  DEFAULT_SKILL_ENTRY,
  TOOLCHAIN_PACKAGES,
  ToolchainSkillProvider,
  apply,
  createToolchainTools,
  inject,
  installBundledSkill,
  isFullAbsolutePath,
  name,
  parseSkillFrontmatter,
  readBundledSkill,
  registerToolchainTools,
  resolveTargetDir,
  runAsyncCommand,
  runCompat,
  runDiagnose,
} from '../src/index.mjs'
import { runCli } from '../src/cli.mjs'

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

describe('4 read-only DSH Agent tools: schema, concurrency, cwd, and semantics', () => {
  const tools = Object.fromEntries(createToolchainTools().map((t) => [t.name, t]))

  it('declares DSH-compliant schemas, honest concurrency flags, and defensive presentCall', () => {
    assert.deepEqual(Object.keys(tools).sort(), [
      'dsh_toolchain_compat',
      'dsh_toolchain_diagnose',
      'dsh_toolchain_preflight',
      'dsh_toolchain_publish_check',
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
    assert.equal(rt.tools.size, 4)

    // Hot-reload tools & skills services: unload + re-mount without duplicate errors
    rt.setService('tools', false)
    assert.equal(rt.tools.size, 0)
    assert.equal(rt.providers.size, 1)
    rt.setService('tools', true)
    assert.equal(rt.tools.size, 4)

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
    assert.equal(rt.tools.size, 4)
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
    assert.equal(active.length, 4)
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
    assert.equal(toolsOnly.tools.size, 4)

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
