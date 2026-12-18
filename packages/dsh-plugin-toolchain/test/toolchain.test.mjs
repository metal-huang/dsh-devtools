import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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
  name,
  parseSkillFrontmatter,
  readBundledSkill,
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
  string: (s, v) => typeof v === 'string' && (!s.enum || s.enum.includes(v)),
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

function withTempDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-toolchain-test-'))
  try {
    return fn(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function makeFakeCordisContext(initialServices = {}) {
  const services = { ...initialServices }
  const pending = []
  const registeredProviders = []
  const registeredTools = []

  const buildScope = (serviceKey) => {
    if (serviceKey === 'skills') {
      return {
        skills: {
          registerProvider(factory) {
            const p = factory({ signal: new AbortController().signal, invalidate() {} })
            registeredProviders.push(p)
            return () => {}
          },
        },
      }
    }
    if (serviceKey === 'tools') {
      return {
        tools: {
          register(def) {
            registeredTools.push(def)
            return () => {}
          },
        },
      }
    }
    return {}
  }

  const ctx = {
    inject(deps, callback) {
      const checkAndRun = () => {
        if (deps.every((d) => services[d])) {
          const scope = Object.assign({}, ...deps.map((d) => buildScope(d)))
          callback(scope)
          return true
        }
        return false
      }
      if (!checkAndRun()) pending.push(checkAndRun)
    },
    provide(serviceKey) {
      services[serviceKey] = true
      for (let i = pending.length - 1; i >= 0; i -= 1) {
        if (pending[i]()) pending.splice(i, 1)
      }
    },
  }
  return { ctx, registeredProviders, registeredTools }
}

function captureCli(argv) {
  const out = []
  const err = []
  const code = runCli(argv, {
    stdout: (s) => out.push(String(s)),
    stderr: (s) => err.push(String(s)),
  })
  return { code, stdout: out.join('\n'), stderr: err.join('\n') }
}

describe('ToolchainSkillProvider & bundled SKILL.md', () => {
  it('loads bundled SKILL.md matching DSH SkillProvider contract and root mirror', async () => {
    const provider = new ToolchainSkillProvider()
    assert.equal(provider.name, 'dsh-plugin-toolchain')
    const list = await provider.list()
    assert.equal(list.length, 1)
    const [cand] = list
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

  it('installBundledSkill copies SKILL.md and guards overwrite unless forced', () => {
    withTempDir((tmp) => {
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

describe('4 read-only DSH Agent tools', () => {
  const tools = Object.fromEntries(createToolchainTools().map((t) => [t.name, t]))

  it('declares DSH-compliant schemas, concurrency safety, and defensive presentCall', () => {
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
      assert.equal(tool.isConcurrencySafe({}), true)
      for (const weird of [null, undefined, 'bad', {}, { dir: '/x', plugin: 'p' }]) {
        const view = tool.presentCall(weird)
        assert.equal(view.card, 'generic')
        assert.equal(view.kind, 'read')
        assert.equal(typeof view.title, 'string')
      }
    }
  })

  it('executes dsh_toolchain_publish_check on self (with and without pack) and on invalid dir', async () => {
    const tool = tools.dsh_toolchain_publish_check
    const okRes = await tool.execute({ dir: PKG_DIR, pack: true })
    assert.equal(okRes.ok, true)
    assert.equal(okRes.errorCount, 0)
    assert.ok(matchesSchema(tool.output.schema, okRes))
    const rendered = tool.output.render({ dir: PKG_DIR }, okRes)
    assert.equal(rendered[0].type, 'text')
    assert.ok(rendered[0].text.includes('PASS'))

    await withTempDir(async (tmp) => {
      const badRes = await tool.execute({ dir: tmp })
      assert.equal(badRes.ok, false)
      assert.ok(badRes.errorCount > 0)
      assert.ok(matchesSchema(tool.output.schema, badRes))
    })
  })

  it('executes dsh_toolchain_diagnose on valid profile, broken plugin, and non-profile dir', async () => {
    const tool = tools.dsh_toolchain_diagnose
    await withTempDir(async (tmp) => {
      const nonProf = await tool.execute({ profileDir: tmp })
      assert.equal(nonProf.ok, false)
      assert.equal(nonProf.isProfileDir, false)
      assert.ok(matchesSchema(tool.output.schema, nonProf))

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

      const healthy = await tool.execute({ profileDir: prof, plugin: 'demo-plugin' })
      assert.equal(healthy.ok, true)
      assert.equal(healthy.isProfileDir, true)
      assert.ok(matchesSchema(tool.output.schema, healthy))

      const missing = await tool.execute({ profileDir: prof, plugin: 'absent-plugin' })
      assert.equal(missing.ok, false)
      assert.ok(missing.issueCount > 0)
      assert.ok(matchesSchema(tool.output.schema, missing))
    })
  })

  it('executes dsh_toolchain_compat in manifest and version modes', async () => {
    const tool = tools.dsh_toolchain_compat
    const selfManifest = await tool.execute({ pluginDir: PKG_DIR })
    assert.equal(selfManifest.mode, 'manifest')
    assert.equal(selfManifest.ok, true)
    assert.equal(selfManifest.manifest.name, 'dsh-plugin-toolchain')
    assert.equal(selfManifest.manifest.patchExists, true)
    assert.ok(matchesSchema(tool.output.schema, selfManifest))

    const badCli = await tool.execute({
      mode: 'version',
      dshCli: 'nonexistent-dsh-binary-xyz-99999',
    })
    assert.equal(badCli.ok, false)
    assert.equal(badCli.verdict, 'UNKNOWN')
    assert.ok(matchesSchema(tool.output.schema, badCli))
  })

  it('executes dsh_toolchain_preflight and catches cross-OS native mismatch', async () => {
    const tool = tools.dsh_toolchain_preflight
    await withTempDir(async (tmp) => {
      const clean = await tool.execute({ dir: tmp })
      assert.equal(clean.ok, true)
      assert.equal(clean.problemCount, 0)
      assert.ok(matchesSchema(tool.output.schema, clean))

      const foreignOs = process.platform === 'win32' ? 'linux' : 'windows'
      mkdirSync(join(tmp, 'node_modules', `jscpd-${foreignOs}-x64`), { recursive: true })
      const dirty = await tool.execute({ dir: tmp })
      assert.equal(dirty.ok, false)
      assert.ok(dirty.problemCount >= 1)
      assert.ok(matchesSchema(tool.output.schema, dirty))
    })
  })

  it('rejects invalid args, unknown args, and pre-aborted signals', async () => {
    const tool = tools.dsh_toolchain_preflight
    await assert.rejects(() => tool.execute({}), /missing required argument "dir"/)
    await assert.rejects(() => tool.execute({ dir: '.', extra: 1 }), /unknown argument "extra"/)
    const ac = new AbortController()
    ac.abort()
    await assert.rejects(() => tool.execute({ dir: '.' }, { signal: ac.signal }), /aborted/)
  })
})

describe('Cordis apply(ctx) optional service degradation', () => {
  it('declares plugin identity with zero hard top-level inject', () => {
    assert.equal(name, 'dsh-plugin-toolchain')
    assert.deepEqual(inject, [])
  })

  it('mounts both, skills-only, tools-only, neither, and late-provided services cleanly', () => {
    const both = makeFakeCordisContext({ skills: true, tools: true })
    assert.equal(apply(both.ctx), undefined)
    assert.equal(both.registeredProviders.length, 1)
    assert.equal(both.registeredTools.length, 4)

    const skillsOnly = makeFakeCordisContext({ skills: true })
    apply(skillsOnly.ctx)
    assert.equal(skillsOnly.registeredProviders.length, 1)
    assert.equal(skillsOnly.registeredTools.length, 0)

    const toolsOnly = makeFakeCordisContext({ tools: true })
    apply(toolsOnly.ctx)
    assert.equal(toolsOnly.registeredProviders.length, 0)
    assert.equal(toolsOnly.registeredTools.length, 4)

    const delayed = makeFakeCordisContext()
    apply(delayed.ctx)
    assert.equal(delayed.registeredProviders.length, 0)
    assert.equal(delayed.registeredTools.length, 0)
    delayed.ctx.provide('skills')
    assert.equal(delayed.registeredProviders.length, 1)
    delayed.ctx.provide('tools')
    assert.equal(delayed.registeredTools.length, 4)

    const disabled = makeFakeCordisContext({ skills: true, tools: true })
    apply(disabled.ctx, { skills: false, tools: false })
    assert.equal(disabled.registeredProviders.length, 0)
    assert.equal(disabled.registeredTools.length, 0)

    let directSkills = 0
    let directTools = 0
    apply({
      skills: {
        registerProvider: () => {
          directSkills += 1
        },
      },
      tools: {
        register: () => {
          directTools += 1
        },
      },
    })
    assert.equal(directSkills, 1)
    assert.equal(directTools, 4)
    assert.doesNotThrow(() => apply(null))
  })
})

describe('Unified CLI subcommands & executable bin', () => {
  it('supports list, print-skill, install-skill, publish-check, compat, preflight, diagnose, repro, help', () => {
    assert.equal(captureCli(['--help']).code, 0)

    const listRes = captureCli(['list', '--json'])
    assert.equal(listRes.code, 0)
    const parsedList = JSON.parse(listRes.stdout)
    assert.equal(parsedList.count, TOOLCHAIN_PACKAGES.length)
    assert.equal(parsedList.count, 14)

    const skillRes = captureCli(['print-skill'])
    assert.equal(skillRes.code, 0)
    assert.ok(skillRes.stdout.includes('name: dsh-plugin-toolchain'))

    const pubRes = captureCli(['publish-check', '--dir', PKG_DIR, '--json'])
    assert.equal(pubRes.code, 0)
    assert.equal(JSON.parse(pubRes.stdout).ok, true)

    const compatRes = captureCli(['compat', '--mode', 'manifest', '--dir', PKG_DIR, '--json'])
    assert.equal(compatRes.code, 0)
    assert.equal(JSON.parse(compatRes.stdout).ok, true)

    withTempDir((tmp) => {
      const preRes = captureCli(['preflight', '--dir', tmp, '--json'])
      assert.equal(preRes.code, 0)
      assert.equal(JSON.parse(preRes.stdout).ok, true)

      const diagRes = captureCli(['diagnose', '--profile-dir', tmp, '--json'])
      assert.equal(diagRes.code, 1)
      assert.equal(JSON.parse(diagRes.stdout).isProfileDir, false)

      const instRes = captureCli(['install-skill', '--dir', join(tmp, 'skills'), '--json'])
      assert.equal(instRes.code, 0)
      assert.ok(existsSync(JSON.parse(instRes.stdout).destFile))

      const reproRes = captureCli(['repro', '--out', tmp, '--plugin', PKG_DIR, '--json'])
      assert.equal(reproRes.code, 0)
      assert.ok(existsSync(JSON.parse(reproRes.stdout).dir))
    })

    assert.equal(captureCli(['unknown-cmd']).code, 2)
    assert.equal(captureCli(['list', '--bad-flag']).code, 2)
    assert.equal(captureCli(['install-skill']).code, 2)
  })

  it('executes bin/dsh-plugin-toolchain.mjs via node subprocess', () => {
    const r = spawnSync(process.execPath, [BIN_PATH, '--help'], { encoding: 'utf8' })
    assert.equal(r.status, 0)
    assert.ok(r.stdout.includes('dsh-plugin-toolchain'))
  })
})
