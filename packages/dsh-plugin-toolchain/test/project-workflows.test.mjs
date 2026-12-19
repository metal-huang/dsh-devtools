import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import {
  CREATED_PLUGINS_DIR,
  applyCreate,
  applyGraduate,
  applyProjectPlan,
  applyTierBootstrap,
  createToolchainTools,
  listCreatedPrototypes,
  parseSkillFrontmatter,
  planCreate,
  planGraduate,
  planTierBootstrap,
  readBundledSkill,
  resolveEffectiveE2eConfigName,
  toPublicProjectPlan,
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

function seedPrototype(
  ws,
  id,
  {
    withSrcClient = false,
    withLegacyE2e = false,
    extraPkg = {},
    patchYaml = null,
    indexJs = 'export function apply() {}\n',
  } = {},
) {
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
        ...extraPkg,
      },
      null,
      2,
    ) + '\n',
  )
  writeFileSync(
    join(pDir, 'cordis.patch.yml'),
    patchYaml ?? `- insert:\n    - id: ${oldPkg}:main\n      name: '${oldPkg}'\n`,
  )
  writeFileSync(join(pDir, 'index.js'), indexJs)
  const clientCode = `window.__ModuleLoader__.load({ id: '${oldPkg}', factory(req) { const storageKey = '${oldPkg}:state'; return { inject: [], apply() { return storageKey } } } })\n`
  writeFileSync(join(pDir, 'client.js'), clientCode)
  if (withSrcClient) {
    mkdirSync(join(pDir, 'src'), { recursive: true })
    writeFileSync(join(pDir, 'src', 'client.js'), clientCode)
  }
  if (withLegacyE2e) {
    writeFileSync(join(pDir, 'e2e.config.mjs'), 'export default { plugin: "." }\n')
  }
  // Seed secret file that MUST be excluded during graduation
  writeFileSync(join(pDir, '.env.local'), 'SECRET=should-not-copy\n')
  return { pDir, oldPkg }
}

describe('Graduate workflow: exporting .dsh-created-plugins prototypes safely', () => {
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

function seedRichPrototype(ws, id, { withLegacyE2e = false } = {}) {
  const oldPkg = `@dsh-local/view-${id}`
  return seedPrototype(ws, id, {
    withLegacyE2e,
    extraPkg: {
      description: `Prototype metadata referencing ${oldPkg}`,
      scripts: { preflight: 'echo custom-preflight', dev: 'node index.js' },
      devDependencies: { 'dsh-isolated-env': '^9.9.9', 'custom-dev-tool': '^1.2.3' },
    },
    patchYaml: [
      '- insert:',
      `    - id: ${oldPkg}:main`,
      `      name: '${oldPkg}'`,
      '      config:',
      `        id: '${oldPkg}'`,
      `        name: '${oldPkg}'`,
      '        items:',
      `          - id: '${oldPkg}:nested-item'`,
      `            name: '${oldPkg}'`,
      '',
    ].join('\n'),
    indexJs: `export const name = '${oldPkg}'\nexport function apply() {}\n`,
  })
}

describe('Graduate conflict safety & YAML/scripts preservation (P1-1, P1-2, P1-3)', () => {
  it('reports conflicts, throws on apply, and leaves existing non-package files byte-identical without --force (P1-1)', async () => {
    await withTempDir('tc-grad-conflict-', (ws) => {
      seedRichPrototype(ws, 'conflict-1')
      const dest = join(ws, 'existing-dest')
      mkdirSync(dest, { recursive: true })
      const sentinelPatch = Buffer.from('# pre-existing cordis.patch.yml — MUST NOT CHANGE\n')
      const sentinelClient = Buffer.from('// pre-existing client.js — MUST NOT CHANGE\n')
      writeFileSync(join(dest, 'cordis.patch.yml'), sentinelPatch)
      writeFileSync(join(dest, 'client.js'), sentinelClient)
      assert.equal(existsSync(join(dest, 'package.json')), false)

      const plan = planGraduate({
        prototypeId: 'conflict-1',
        workspaceDir: ws,
        targetDir: dest,
        name: 'dsh-grad-conflict',
      })
      assert.equal(plan.ok, false)
      assert.ok(plan.conflicts.some((c) => c.path === 'cordis.patch.yml'))
      assert.ok(plan.conflicts.some((c) => c.path === 'client.js'))

      assert.throws(
        () =>
          applyGraduate({
            prototypeId: 'conflict-1',
            workspaceDir: ws,
            targetDir: dest,
            name: 'dsh-grad-conflict',
          }),
        /conflict/,
      )
      assert.equal(existsSync(join(dest, 'package.json')), false)
      assert.equal(Buffer.compare(readFileSync(join(dest, 'cordis.patch.yml')), sentinelPatch), 0)
      assert.equal(Buffer.compare(readFileSync(join(dest, 'client.js')), sentinelClient), 0)

      // Even direct applyProjectPlan with empty conflicts refuses to overwrite existing files without force
      const direct = applyProjectPlan(
        {
          ok: true,
          kind: 'graduate',
          target: dest,
          conflicts: [],
          _writes: [{ path: 'client.js', operation: 'merge', content: '// overwritten\n' }],
        },
        { dryRun: false, force: false },
      )
      assert.deepEqual(direct.writtenFiles, [])
      assert.deepEqual(direct.preservedFiles, ['client.js'])
      assert.equal(Buffer.compare(readFileSync(join(dest, 'client.js')), sentinelClient), 0)

      // P1-R2-5: stripped public plan from toPublicProjectPlan must throw before creating target directory
      const strippedDest = join(ws, 'must-not-be-created')
      const strippedPlan = toPublicProjectPlan(
        planCreate({ dir: strippedDest, name: 'dsh-stripped-demo', template: 'host-tool' }),
      )
      assert.throws(() => applyProjectPlan(strippedPlan), /_writes|public plan/i)
      assert.equal(existsSync(strippedDest), false, 'must not create empty target dir')
    })
  })

  it('preserves scripts/devDependencies, keeps YAML config untouched, and flags residual refs in package.json, patch, and index.js (P1-2 & P1-3)', async () => {
    await withTempDir('tc-grad-preserve-', (ws) => {
      const { oldPkg } = seedRichPrototype(ws, 'nested-2')
      const dest = join(ws, 'dsh-nested-out')

      const plan = planGraduate({
        prototypeId: 'nested-2',
        workspaceDir: ws,
        targetDir: dest,
        name: 'dsh-nested-out',
        profile: 'minimal',
      })
      assert.equal(plan.ok, true)
      assert.equal(plan.preservedScripts.preflight, 'echo custom-preflight')
      assert.equal(plan.preservedDevDependencies['dsh-isolated-env'], '^9.9.9')

      const unresolvedFiles = new Set(plan.unresolvedReferences.map((u) => u.file))
      assert.ok(unresolvedFiles.has('package.json'), 'must report residual old ref in package.json')
      assert.ok(
        unresolvedFiles.has('cordis.patch.yml'),
        'must report residual old ref in cordis.patch.yml config:',
      )
      assert.ok(unresolvedFiles.has('index.js'), 'must report residual old ref in index.js')
      assert.ok(plan.unresolvedReferences.every((u) => u.token === oldPkg))

      applyGraduate({
        prototypeId: 'nested-2',
        workspaceDir: ws,
        targetDir: dest,
        name: 'dsh-nested-out',
        profile: 'minimal',
      })

      const pkg = JSON.parse(readFileSync(join(dest, 'package.json'), 'utf8'))
      assert.equal(pkg.name, 'dsh-nested-out')
      assert.equal(pkg.scripts.preflight, 'echo custom-preflight')
      assert.equal(pkg.scripts.dev, 'node index.js')
      assert.ok(pkg.scripts['check:publish'])
      assert.equal(pkg.devDependencies['dsh-isolated-env'], '^9.9.9')
      assert.equal(pkg.devDependencies['custom-dev-tool'], '^1.2.3')
      assert.ok(pkg.devDependencies['dsh-plugin-publish-check'])

      const patch = readFileSync(join(dest, 'cordis.patch.yml'), 'utf8')
      assert.ok(patch.includes('- id: dsh-nested-out:main'))
      assert.ok(patch.includes("      name: 'dsh-nested-out'"))
      // Nested config fields (map keys and list items) must NOT be rewritten
      assert.ok(patch.includes("        id: '@dsh-local/view-nested-2'"))
      assert.ok(patch.includes("        name: '@dsh-local/view-nested-2'"))
      assert.ok(patch.includes("          - id: '@dsh-local/view-nested-2:nested-item'"))
      assert.ok(patch.includes("            name: '@dsh-local/view-nested-2'"))
    })
  })

  it('ignores nested - insert: inside config.items and still migrates the second sibling plugin row (P1-R2-3)', async () => {
    await withTempDir('tc-grad-nested-insert-', (ws) => {
      const oldPkg = '@dsh-local/view-dual'
      seedPrototype(ws, 'dual', {
        patchYaml: [
          '- insert:',
          `    - id: ${oldPkg}:first`,
          `      name: '${oldPkg}'`,
          '      config:',
          '        items:',
          '          - insert:',
          `              - id: ${oldPkg}:inner`,
          `                name: '${oldPkg}'`,
          `    - id: ${oldPkg}:second`,
          `      name: '${oldPkg}/sub'`,
          '',
        ].join('\n'),
      })
      const dest = join(ws, 'dsh-dual-out')
      const plan = planGraduate({
        prototypeId: 'dual',
        workspaceDir: ws,
        targetDir: dest,
        name: 'dsh-dual-out',
      })
      assert.equal(plan.ok, true)
      assert.equal(plan.rowIdMap[`${oldPkg}:first`], 'dsh-dual-out:first')
      assert.equal(plan.rowIdMap[`${oldPkg}:second`], 'dsh-dual-out:second')
      assert.equal(plan.rowIdMap[`${oldPkg}:inner`], undefined)
      assert.ok(plan.unresolvedReferences.some((u) => u.file === 'cordis.patch.yml'))

      applyGraduate({
        prototypeId: 'dual',
        workspaceDir: ws,
        targetDir: dest,
        name: 'dsh-dual-out',
      })
      const patch = readFileSync(join(dest, 'cordis.patch.yml'), 'utf8')
      assert.ok(patch.includes('- id: dsh-dual-out:first'))
      assert.ok(patch.includes("      name: 'dsh-dual-out'"))
      assert.ok(patch.includes(`              - id: ${oldPkg}:inner`))
      assert.ok(patch.includes(`                name: '${oldPkg}'`))
      assert.ok(patch.includes('- id: dsh-dual-out:second'))
      assert.ok(patch.includes("      name: 'dsh-dual-out/sub'"))
    })
  })
})

describe('Legacy E2E config preservation & recommendedCommand fidelity (P1-4 & P2-4)', () => {
  it('points test:e2e & bench to legacy e2e.config.mjs on init/graduate and preserves --id/--slot/--source in recommendedCommand (P1-4 & P2-4)', async () => {
    await withTempDir('tc-legacy-e2e-', (ws) => {
      // 1. init --profile e2e with legacy e2e.config.mjs
      const initDir = join(ws, 'legacy-init')
      mkdirSync(initDir, { recursive: true })
      writeFileSync(
        join(initDir, 'package.json'),
        JSON.stringify({ name: 'dsh-legacy-init', version: '0.1.0' }) + '\n',
      )
      writeFileSync(join(initDir, 'e2e.config.mjs'), 'export default { plugin: "." }\n')
      assert.equal(resolveEffectiveE2eConfigName(initDir), 'e2e.config.mjs')

      applyTierBootstrap({ dir: initDir, profile: 'e2e' })
      const initPkg = JSON.parse(readFileSync(join(initDir, 'package.json'), 'utf8'))
      assert.equal(initPkg.scripts['test:e2e'], 'dsh-plugin-e2e run --config e2e.config.mjs')
      assert.equal(initPkg.scripts.bench, 'dsh-plugin-bench run --config ./e2e.config.mjs --runs 5')
      assert.equal(existsSync(join(initDir, 'dsh-e2e.config.mjs')), false)

      // 2. graduate --profile e2e with legacy e2e.config.mjs & --source recommendedCommand
      const { pDir } = seedRichPrototype(ws, 'legacy-grad', { withLegacyE2e: true })
      const gradDest = join(ws, 'dsh-legacy-grad')
      const gradPlan = planGraduate({
        sourceDir: pDir,
        targetDir: gradDest,
        name: 'dsh-legacy-grad',
        profile: 'e2e',
      })
      assert.ok(
        gradPlan.recommendedCommand.includes(`--source ${JSON.stringify(pDir)}`),
        `expected --source in recommendedCommand: ${gradPlan.recommendedCommand}`,
      )
      assert.match(gradPlan.recommendedCommand, /--name dsh-legacy-grad/)
      assert.match(gradPlan.recommendedCommand, /--profile e2e/)

      applyGraduate({
        sourceDir: pDir,
        targetDir: gradDest,
        name: 'dsh-legacy-grad',
        profile: 'e2e',
      })
      const gradPkg = JSON.parse(readFileSync(join(gradDest, 'package.json'), 'utf8'))
      assert.equal(gradPkg.scripts['test:e2e'], 'dsh-plugin-e2e run --config e2e.config.mjs')
      assert.equal(gradPkg.scripts.bench, 'dsh-plugin-bench run --config ./e2e.config.mjs --runs 5')
      assert.equal(existsSync(join(gradDest, 'e2e.config.mjs')), true)
      assert.equal(existsSync(join(gradDest, 'dsh-e2e.config.mjs')), false)

      // 3. graduate with explicit workspaceDir preserves --workspace in recommendedCommand (P2-R2-1)
      const wsGradPlan = planGraduate({
        prototypeId: 'legacy-grad',
        workspaceDir: ws,
        targetDir: join(ws, 'dsh-ws-grad'),
        name: 'dsh-ws-grad',
        profile: 'minimal',
      })
      assert.ok(
        wsGradPlan.recommendedCommand.includes(`--workspace ${JSON.stringify(ws)}`),
        `expected --workspace in recommendedCommand: ${wsGradPlan.recommendedCommand}`,
      )

      // 4. create recommendedCommand preserves --id and --slot
      const createPlan = planCreate({
        dir: join(ws, 'slot-demo'),
        name: 'dsh-slot-demo',
        template: 'ui-panel',
        id: 'custom-slot-id',
        slot: 'plugins.detail.section',
        profile: 'e2e',
      })
      assert.match(createPlan.recommendedCommand, /--id custom-slot-id/)
      assert.match(createPlan.recommendedCommand, /--slot plugins\.detail\.section/)
      assert.match(createPlan.recommendedCommand, /--profile e2e/)
    })
  })
})
