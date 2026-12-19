import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import {
  CREATED_PLUGINS_DIR,
  applyCreate,
  applyGraduate,
  createToolchainTools,
  listCreatedPrototypes,
  parseSkillFrontmatter,
  planCreate,
  planGraduate,
  planTierBootstrap,
  readBundledSkill,
} from '../src/index.mjs'
import { captureCli, withTempDir } from './_helpers.mjs'

describe('Create Mode cooperation & SKILL.md trigger contract', () => {
  it('keeps SKILL.md description <= 500 chars and defers DSH APIs/implementation/install to official dsh-doc', () => {
    const skill = readBundledSkill()
    const fm = parseSkillFrontmatter(skill.raw)
    assert.equal(fm.name, 'dsh-plugin-toolchain')
    assert.ok(fm.description.length <= 500, `description too long: ${fm.description.length}`)
    assert.match(fm.description, /dsh-doc/i)
    assert.doesNotMatch(skill.raw, /Only remember one entry point/i)
    assert.match(skill.raw, /cordis_inspect/)
    assert.match(skill.raw, /plugin_manager/)
  })
})

describe('Unified create workflow & E2E config deduplication', () => {
  it('creates all 3 templates with passing plugin-specific unit tests and unified dsh-e2e.config.mjs', async () => {
    for (const template of ['host-tool', 'ui-panel', 'fullstack']) {
      await withTempDir(`tc-create-${template}-`, (root) => {
        const dest = join(root, `demo-${template}`)
        const dry = applyCreate({
          dir: dest,
          name: `dsh-demo-${template}`,
          template,
          profile: template === 'fullstack' ? 'e2e' : 'minimal',
          dryRun: true,
        })
        assert.equal(dry.dryRun, true)
        assert.equal(dry.applied, false)
        assert.equal(existsSync(dest), false, 'dry-run must not write anything')

        const applied = applyCreate({
          dir: dest,
          name: `dsh-demo-${template}`,
          template,
          profile: template === 'fullstack' ? 'e2e' : 'minimal',
        })
        assert.equal(applied.applied, true)
        const pkg = JSON.parse(readFileSync(join(dest, 'package.json'), 'utf8'))
        assert.equal(pkg.private, true)
        assert.equal(pkg.name, `dsh-demo-${template}`)
        assert.ok(pkg.devDependencies['dsh-plugin-publish-check'])
        if (template === 'fullstack') {
          assert.ok(existsSync(join(dest, 'dsh-e2e.config.mjs')))
          assert.equal(existsSync(join(dest, 'e2e.config.mjs')), false)
        }
        // Run generated unit tests directly via node --test
        const t = spawnSync(process.execPath, ['--test', join(dest, 'test', 'plugin.test.mjs')], {
          cwd: dest,
          encoding: 'utf8',
        })
        assert.equal(t.status, 0, `${template} unit test failed:\n${t.stdout}\n${t.stderr}`)

        // Second create without --force must report conflict and refuse overwrite
        const secondPlan = planCreate({ dir: dest, name: `dsh-demo-${template}`, template })
        assert.equal(secondPlan.ok, false)
        assert.ok(secondPlan.conflicts.some((c) => c.path === 'package.json'))
        assert.throws(
          () => applyCreate({ dir: dest, name: `dsh-demo-${template}`, template }),
          /conflict/,
        )
      })
    }
  })

  it('prevents init --profile e2e from creating duplicate dsh-e2e.config.mjs when legacy e2e.config.mjs exists', async () => {
    await withTempDir('tc-init-dedup-', (dir) => {
      writeFileSync(
        join(dir, 'package.json'),
        JSON.stringify({ name: 'legacy-plugin', version: '0.1.0' }) + '\n',
      )
      writeFileSync(join(dir, 'e2e.config.mjs'), 'export default { plugin: "." }\n')
      const plan = planTierBootstrap({ dir, profile: 'e2e' })
      assert.equal(
        plan.filesToCreate.some((f) => f.path === 'dsh-e2e.config.mjs'),
        false,
        'must not create duplicate dsh-e2e.config.mjs',
      )
      assert.ok(
        plan.skippedFiles.some(
          (f) => f.path === 'dsh-e2e.config.mjs' && /legacy e2e\.config\.mjs/.test(f.reason),
        ),
      )
    })
  })
})

describe('Graduate workflow: exporting .dsh-created-plugins prototypes safely', () => {
  function seedPrototype(ws, id, { withSrcClient = false } = {}) {
    const pDir = join(ws, CREATED_PLUGINS_DIR, id)
    mkdirSync(pDir, { recursive: true })
    const oldPkg = `@dsh-local/view-${id}`
    writeFileSync(
      join(pDir, 'package.json'),
      JSON.stringify(
        {
          name: oldPkg,
          version: '0.1.0',
          private: true,
          type: 'module',
          exports: { '.': './index.js', './client': './client.js' },
          dsh: {
            bundle: { patch: './cordis.patch.yml' },
            client: { platform: 'web', immediately: true, inject: [] },
          },
        },
        null,
        2,
      ) + '\n',
    )
    writeFileSync(
      join(pDir, 'cordis.patch.yml'),
      `- insert:\n    - id: ${oldPkg}:main\n      name: '${oldPkg}'\n`,
    )
    writeFileSync(join(pDir, 'index.js'), 'export function apply() {}\n')
    const clientCode = `window.__ModuleLoader__.load({ id: '${oldPkg}', factory(req) { const storageKey = '${oldPkg}:state'; return { inject: [], apply() { return storageKey } } } })\n`
    writeFileSync(join(pDir, 'client.js'), clientCode)
    if (withSrcClient) {
      mkdirSync(join(pDir, 'src'), { recursive: true })
      writeFileSync(join(pDir, 'src', 'client.js'), clientCode)
    }
    // Seed secret file that MUST be excluded during graduation
    writeFileSync(join(pDir, '.env.local'), 'SECRET=should-not-copy\n')
    return { pDir, oldPkg }
  }

  it('discovers prototypes, migrates structured identities, flags unresolved references, and preserves original', async () => {
    await withTempDir('tc-grad-', (ws) => {
      const { pDir, oldPkg } = seedPrototype(ws, 'board-42')
      const listing = listCreatedPrototypes({ workspaceDir: ws })
      assert.equal(listing.exists, true)
      assert.equal(listing.prototypes.length, 1)
      assert.equal(listing.prototypes[0].packageName, oldPkg)
      assert.equal(listing.prototypes[0].sourceComplete, false)
      assert.equal(listing.prototypes[0].buildReproducible, false)

      const dest = join(ws, 'dsh-board-pro')
      const plan = planGraduate({
        prototypeId: 'board-42',
        workspaceDir: ws,
        targetDir: dest,
        name: '@example/dsh-board-pro',
        profile: 'minimal',
      })
      assert.equal(plan.ok, true)
      assert.equal(plan.oldPackageName, oldPkg)
      assert.equal(plan.packageName, '@example/dsh-board-pro')
      assert.equal(plan.rowIdMap[`${oldPkg}:main`], 'dsh-board-pro:main')
      assert.equal(plan.originalPrototypePreserved, true)
      assert.equal(plan.publishingDisabled, true)
      // Must NOT blindly rewrite storageKey inside client.js; instead flag as unresolvedReference!
      assert.ok(
        plan.unresolvedReferences.some((u) => u.file === 'client.js' && u.token === oldPkg),
        'residual storageKey reference must be flagged for manual review',
      )
      assert.ok(plan.warnings.some((w) => w.code === 'license-requires-confirmation'))
      assert.ok(plan.warnings.some((w) => w.code === 'compiled-client-only'))

      const applied = applyGraduate({
        prototypeId: 'board-42',
        workspaceDir: ws,
        targetDir: dest,
        name: '@example/dsh-board-pro',
      })
      assert.equal(applied.applied, true)
      // Secret file excluded
      assert.equal(existsSync(join(dest, '.env.local')), false)
      // Original prototype untouched
      const origPkg = JSON.parse(readFileSync(join(pDir, 'package.json'), 'utf8'))
      assert.equal(origPkg.name, oldPkg)
      // Graduated package keeps private: true and no fabricated license
      const nextPkg = JSON.parse(readFileSync(join(dest, 'package.json'), 'utf8'))
      assert.equal(nextPkg.name, '@example/dsh-board-pro')
      assert.equal(nextPkg.private, true)
      assert.equal(nextPkg.license, undefined)
      // Patch migrated structurally
      const nextPatch = readFileSync(join(dest, 'cordis.patch.yml'), 'utf8')
      assert.match(nextPatch, /id: dsh-board-pro:main/)
      assert.match(nextPatch, /name: '@example\/dsh-board-pro'/)
      // ModuleLoader id migrated while storageKey preserved for human review
      const nextClient = readFileSync(join(dest, 'client.js'), 'utf8')
      assert.match(nextClient, /id: '@example\/dsh-board-pro'/)
      assert.match(nextClient, /storageKey = '@dsh-local\/view-board-42:state'/)

      // Reject in-place overwrite
      assert.throws(
        () => planGraduate({ prototypeId: 'board-42', workspaceDir: ws, targetDir: pDir }),
        /new directory/,
      )
    })
  })

  it('supports CLI create, graduate --list, graduate --dry-run, and read-only project_plan Agent tool', async () => {
    await withTempDir('tc-cli-wf-', async (ws) => {
      seedPrototype(ws, 'mini-1', { withSrcClient: true })

      const listRes = await captureCli(['graduate', '--list', '--workspace', ws, '--json'])
      assert.equal(listRes.code, 0)
      const listJson = JSON.parse(listRes.stdout)
      assert.equal(listJson.prototypes.length, 1)
      assert.equal(listJson.prototypes[0].sourceComplete, true)

      const createDry = await captureCli([
        'create',
        'dsh-cli-demo',
        '--dir',
        join(ws, 'cli-demo'),
        '--template',
        'host-tool',
        '--dry-run',
        '--json',
      ])
      assert.equal(createDry.code, 0)
      const createJson = JSON.parse(createDry.stdout)
      assert.equal(createJson.dryRun, true)
      assert.equal(existsSync(join(ws, 'cli-demo')), false)

      // Read-only Agent planning tool never writes files
      const tools = Object.fromEntries(createToolchainTools().map((t) => [t.name, t]))
      const planOut = await tools.dsh_toolchain_project_plan.execute(
        { action: 'graduate', workspaceDir: ws, prototypeId: 'mini-1', dir: join(ws, 'grad-out') },
        {},
      )
      assert.equal(planOut.ok, true)
      assert.equal(planOut.action, 'graduate')
      assert.equal(
        existsSync(join(ws, 'grad-out')),
        false,
        'Agent tool must stay strictly read-only',
      )
    })
  })
})
