import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { gzipSync } from 'node:zlib'
import {
  CONNECTION_ROUTES,
  apply,
  applyCreate,
  createToolchainService,
  createToolchainTools,
  evaluatePluginDeclaredCompat,
  planVerification,
  registerConnectionRoutes,
  runVerify,
} from '../src/index.mjs'
import { captureCli, withTempDir } from './_helpers.mjs'

const PKG_DIR = dirname(dirname(fileURLToPath(import.meta.url)))

describe('Dev Verify (V0 static, V1 unit, V2 one-shot worker load probe + negative proofs)', () => {
  it('separates plugin declared engines.dsh compat from toolchain compat', async () => {
    await withTempDir('tc-compat-', (dir) => {
      writeFileSync(
        join(dir, 'package.json'),
        JSON.stringify({ name: 'demo', version: '0.1.0', engines: { dsh: '>=0.3.0' } }),
      )
      assert.equal(evaluatePluginDeclaredCompat(dir, '0.3.1').status, 'passed')
      assert.equal(evaluatePluginDeclaredCompat(dir, '0.2.2').status, 'failed')
      assert.equal(evaluatePluginDeclaredCompat(dir, null).status, 'unknown')
    })
  })

  it('passes V0 + V1 + V2 on a freshly created fullstack plugin and FAILS loudly on broken plugin (negative proof)', async () => {
    await withTempDir('tc-verify-', async (root) => {
      const goodDir = join(root, 'good-plugin')
      applyCreate({
        dir: goodDir,
        name: 'dsh-good-demo',
        template: 'fullstack',
        profile: 'minimal',
      })

      const plan = planVerification({ dir: goodDir, stages: ['static', 'unit', 'load'] })
      assert.equal(plan.ok, true)
      assert.equal(plan.stages.unit.ready, true)
      assert.equal(plan.stages.unit.testFileCount, 1)

      const report = await runVerify({
        dir: goodDir,
        stages: ['static', 'unit', 'load'],
        dshCli: '__nonexistent_dsh__',
      })
      assert.equal(report.ok, true)
      assert.equal(report.results.static.status, 'passed')
      assert.equal(report.results.unit.status, 'passed')
      assert.equal(report.results.load.status, 'passed')
      assert.equal(report.results.load.layers.plugin.hostActivated, true)
      assert.ok(
        report.results.load.layers.plugin.registeredTools.includes('dsh_good_demo_analyze_text'),
      )
      assert.ok(
        report.results.load.layers.plugin.registeredRoutes.includes('/api/dsh-good-demo/analyze'),
      )
      assert.equal(report.results.load.layers.behavior.status, 'passed')
      assert.equal(report.results.load.layers.runtime.status, 'unsupported')

      // NEGATIVE PROOF: remove tool registration & break host entry -> MUST fail V1 & V2!
      writeFileSync(
        join(goodDir, 'index.js'),
        'export function apply() { throw new Error("broken init") }\n',
      )
      const badReport = await runVerify({
        dir: goodDir,
        stages: ['unit', 'load'],
        dshCli: '__nonexistent_dsh__',
      })
      assert.equal(badReport.ok, false)
      assert.equal(badReport.status, 'failed')
      assert.equal(badReport.results.unit.status, 'failed')
      assert.equal(badReport.results.load.status, 'failed')
      assert.equal(badReport.results.load.layers.plugin.hostActivated, false)
      assert.match(badReport.results.load.layers.plugin.error, /broken init/)

      // CLI verify --plan & read-only Agent tool
      const cliPlan = await captureCli([
        'verify',
        '--dir',
        goodDir,
        '--unit',
        '--load',
        '--plan',
        '--json',
      ])
      assert.equal(cliPlan.code, 0)
      assert.equal(JSON.parse(cliPlan.stdout).mode, 'plan')

      const tools = Object.fromEntries(createToolchainTools().map((t) => [t.name, t]))
      const toolPlan = await tools.dsh_toolchain_verify_plan.execute(
        { dir: goodDir, stages: ['static', 'unit'] },
        {},
      )
      assert.equal(toolPlan.ok, true)
      assert.equal(toolPlan.executesTargetCode, true)
      assert.match(toolPlan.isolationBoundaryNote, /NOT an OS security sandbox/i)
    })
  })

  it('exercises isolated DSH_HOME runtime probe, diagnose runFileChecks, and safeRemoveHome cleanup with a stub dsh CLI', async () => {
    await withTempDir('tc-iso-probe-', async (root) => {
      const demoDir = join(root, 'probe-demo')
      applyCreate({
        dir: demoDir,
        name: 'dsh-probe-demo',
        template: 'host-tool',
        profile: 'minimal',
      })
      const stubPath = join(root, process.platform === 'win32' ? 'fake-dsh.cmd' : 'fake-dsh.sh')
      if (process.platform === 'win32') {
        writeFileSync(
          stubPath,
          [
            '@echo off',
            'if "%~1"=="--version" goto ver',
            'echo {"ok":true}',
            'exit /b 0',
            ':ver',
            'echo 0.3.0-rc.4',
            'exit /b 0',
            '',
          ].join('\r\n'),
        )
      } else {
        writeFileSync(
          stubPath,
          '#!/bin/sh\nif [ "$1" = "--version" ]; then echo "0.3.0-rc.4"; exit 0; fi\necho \'{"ok":true}\'\nexit 0\n',
        )
        chmodSync(stubPath, 0o755)
      }

      const report = await runVerify({
        dir: demoDir,
        stages: ['static', 'load'],
        dshCli: stubPath,
      })
      assert.equal(report.ok, true)
      assert.equal(report.results.static.declaredCompat.status, 'passed')
      assert.equal(report.results.load.status, 'passed')
      assert.equal(report.results.load.layers.runtime.status, 'passed')
      assert.equal(report.results.load.layers.plugin.profileCheck.status, 'passed')
      assert.equal(report.results.load.layers.plugin.profileCheck.diagnoseIssueCount, 0)
      assert.equal(report.results.load.cleanup.status, 'passed')
    })
  })
})

describe('ToolchainService & Connection Fetch routes security boundary', () => {
  it('enforces opaque workspaceId/projectId, rejects unknown fields & arbitrary paths, and disposes routes cleanly', async () => {
    await withTempDir('tc-conn-', async (ws) => {
      const projDir = join(ws, 'packages', 'demo-plug')
      mkdirSync(projDir, { recursive: true })
      applyCreate({
        dir: projDir,
        name: 'dsh-conn-demo',
        template: 'host-tool',
        profile: 'minimal',
      })

      const routes = new Map()
      const fakeCtx = {
        connection: {
          fetch: {
            register(def) {
              assert.equal(def.requestBody, 'buffered')
              assert.deepEqual(def.methods, ['POST'])
              routes.set(def.path, def)
              return () => routes.delete(def.path)
            },
          },
        },
      }
      const service = createToolchainService({
        allowedWorkspaces: [ws],
        dshCli: '__nonexistent_dsh__',
      })
      const dispose = registerConnectionRoutes(fakeCtx, service)
      assert.equal(routes.size, Object.keys(CONNECTION_ROUTES).length)

      // 1. Overview returns opaque IDs, never raw disk paths
      const ovRes = await routes.get(CONNECTION_ROUTES.overview).fetch(
        new Request('http://127.0.0.1/api/dsh-plugin-toolchain/overview', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{}',
        }),
      )
      assert.equal(ovRes.status, 200)
      const ov = await ovRes.json()
      assert.equal(ov.workspaces.length, 1)
      assert.equal(ov.projects.length, 1)
      assert.doesNotMatch(JSON.stringify(ov), new RegExp(ws.replace(/\\/g, '\\\\'), 'i'))

      // 2. Rejects arbitrary filesystem fields (cwd / profileDir / registry / dshCli)
      const badFieldRes = await routes.get(CONNECTION_ROUTES.inspectProject).fetch(
        new Request('http://127.0.0.1/api/dsh-plugin-toolchain/inspect-project', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ projectId: ov.projects[0].projectId, cwd: 'C:\\Windows' }),
        }),
      )
      assert.equal(badFieldRes.status, 400)

      // 3. Rejects non-JSON Content-Type
      const badCtRes = await routes.get(CONNECTION_ROUTES.overview).fetch(
        new Request('http://127.0.0.1/api/dsh-plugin-toolchain/overview', {
          method: 'POST',
          headers: { 'content-type': 'text/plain' },
          body: '{}',
        }),
      )
      assert.equal(badCtRes.status, 415)

      // 4. Inspect registered project succeeds statically
      const inspRes = await routes.get(CONNECTION_ROUTES.inspectProject).fetch(
        new Request('http://127.0.0.1/api/dsh-plugin-toolchain/inspect-project', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ projectId: ov.projects[0].projectId }),
        }),
      )
      assert.equal(inspRes.status, 200)
      const insp = await inspRes.json()
      assert.equal(insp.targetCodeExecuted, false)
      assert.equal(insp.checks.structure.status, 'passed')
      assert.doesNotMatch(JSON.stringify(insp), new RegExp(ws.replace(/\\/g, '\\\\'), 'i'))

      // 4b. Create plan & verify plan routes also redact all absolute workspace paths
      const createPlanRes = await routes.get(CONNECTION_ROUTES.projectPlan).fetch(
        new Request('http://127.0.0.1/api/dsh-plugin-toolchain/project-plan', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            action: 'create',
            workspaceId: ov.workspaces[0].workspaceId,
            name: 'dsh-ui-redacted',
            template: 'host-tool',
          }),
        }),
      )
      assert.equal(createPlanRes.status, 200)
      const createPlanBody = await createPlanRes.json()
      assert.doesNotMatch(
        JSON.stringify(createPlanBody),
        new RegExp(ws.replace(/\\/g, '\\\\'), 'i'),
      )
      assert.match(createPlanBody.recommendedCommand, /--dir \.\/dsh-ui-redacted/)

      // 5. Rejects unknown/unauthorized projectId
      const unauthRes = await routes.get(CONNECTION_ROUTES.inspectProject).fetch(
        new Request('http://127.0.0.1/api/dsh-plugin-toolchain/inspect-project', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ projectId: 'proj_fake000000' }),
        }),
      )
      assert.equal(unauthRes.status, 400)

      // 6. Clean dispose removes all routes
      dispose()
      assert.equal(routes.size, 0)

      // 7. Full apply(ctx) wires connection routes cleanly under strict Cordis inject proxy
      // and reads authorized workspaces via scope.get('workspaceRegistry') without throwing.
      const applyRoutes = new Map()
      const fullDisposers = []
      const strictScope = new Proxy(
        {
          connection: {
            fetch: {
              register(def) {
                applyRoutes.set(def.path, def)
                return () => applyRoutes.delete(def.path)
              },
            },
          },
          get(serviceName) {
            if (serviceName === 'workspaceRegistry') {
              return { list: () => [{ path: ws }] }
            }
            return undefined
          },
        },
        {
          get(target, prop) {
            if (prop === 'workspace' || prop === 'cwd') {
              throw new Error(`cannot get property "${String(prop)}" without inject`)
            }
            return target[prop]
          },
        },
      )
      apply({
        inject(services, mount) {
          if (services.includes('connection')) {
            const d = mount(strictScope)
            if (typeof d === 'function') fullDisposers.push(d)
          }
        },
      })
      assert.equal(applyRoutes.size, Object.keys(CONNECTION_ROUTES).length)
      const strictOvRes = await applyRoutes.get(CONNECTION_ROUTES.overview).fetch(
        new Request('http://127.0.0.1/api/dsh-plugin-toolchain/overview', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{}',
        }),
      )
      assert.equal(strictOvRes.status, 200)
      const strictOv = await strictOvRes.json()
      assert.equal(strictOv.workspaces.length, 1)
      assert.equal(strictOv.projects.length, 1)
      for (const d of fullDisposers) d()
      assert.equal(applyRoutes.size, 0)
    })
  })
})

describe('Official Plugins-page Client UI (client.js) contract & budget', () => {
  it('stays under 20 KiB gzipped, zero primitives imports, and registers all 3 Plugins-page slots cleanly', () => {
    const clientPath = join(PKG_DIR, 'client.js')
    assert.ok(existsSync(clientPath), 'client.js must exist at package root')
    const code = readFileSync(clientPath, 'utf8')
    assert.doesNotMatch(
      code,
      /dsh-client-ui-primitives/,
      'must NEVER import dsh-client-ui-primitives',
    )
    assert.match(code, /--dsw-alias-/, 'must use official --dsw-alias-* theme tokens')

    const gzBytes = gzipSync(Buffer.from(code, 'utf8')).length
    assert.ok(gzBytes <= 20 * 1024, `client.js gzip (${gzBytes}B) exceeded 20 KiB budget`)

    // Load client module in isolated VM sandbox
    let loaded = null
    vm.runInNewContext(code, {
      window: {
        __ModuleLoader__: {
          load(entry) {
            loaded = entry
          },
        },
      },
    })
    assert.ok(loaded)
    assert.equal(loaded.id, 'dsh-plugin-toolchain')

    const fakeReact = {
      createElement(type, props, ...children) {
        return { type, props: props || {}, children }
      },
      useState(init) {
        return [typeof init === 'function' ? init() : init, () => {}]
      },
      useEffect() {},
      useRef(init) {
        return { current: init }
      },
    }
    const mod = loaded.factory((id) => (id === 'react' ? fakeReact : null))
    const declaredInject = Array.from(mod.inject)
    assert.deepEqual(declaredInject, ['slots', 'locale'])

    const slotRegs = new Map()
    const localeRegs = []
    const rawCtx = {
      effect(fn) {
        if (typeof fn === 'function') fn()
      },
      locale: {
        register(ns, dicts) {
          localeRegs.push({ ns, langs: Object.keys(dicts).sort() })
          return () => {}
        },
        bind() {
          return (k) => k
        },
      },
      slots: {
        inject(_name, fn) {
          fn()
        },
        register(meta, Comp) {
          slotRegs.set(meta.name, { meta, Comp })
        },
      },
    }
    // Enforce Cordis strict inject guard (throws if apply reads undeclared service like ctx.locale).
    const guardedCtx = new Proxy(rawCtx, {
      get(target, prop) {
        if ((prop === 'locale' || prop === 'slots') && !declaredInject.includes(prop)) {
          throw new Error(`cannot get property "${String(prop)}" without inject`)
        }
        return target[prop]
      },
    })
    mod.apply(guardedCtx)

    assert.equal(localeRegs.length, 1)
    assert.deepEqual(localeRegs[0].langs, ['en', 'zh'])
    assert.ok(slotRegs.has('plugins.tab'))
    assert.ok(slotRegs.has('plugins.detail.section'))
    assert.ok(slotRegs.has('plugins.add.actions'))

    // Render plugins.tab cleanly
    const tabTree = slotRegs.get('plugins.tab').Comp({ t: (k) => k, install() {} })
    assert.equal(tabTree.props['data-testid'], 'toolchain-tab')

    // Render plugins.detail.section: MUST return null for `item` (no pkg), render for `bundle` and `row`
    const detailComp = slotRegs.get('plugins.detail.section').Comp
    assert.equal(detailComp({ subject: { kind: 'item', id: 'settings-general' } }), null)
    const bundleTree = detailComp({
      subject: { kind: 'bundle', pkg: { name: 'demo-pkg', version: '1.0.0', official: false } },
      t: (k) => k,
    })
    assert.equal(bundleTree.props['data-testid'], 'toolchain-detail-section')
    const rowTree = detailComp({
      subject: {
        kind: 'row',
        pkg: { name: 'demo-pkg', version: '1.0.0', official: true },
        row: { rowId: 'r1' },
      },
      t: (k) => k,
    })
    assert.equal(rowTree.props['data-testid'], 'toolchain-detail-section')

    // Render plugins.add.actions and test onDismiss
    let dismissed = false
    const addBtn = slotRegs.get('plugins.add.actions').Comp({
      t: (k) => k,
      onDismiss() {
        dismissed = true
      },
    })
    assert.equal(addBtn.props['data-testid'], 'toolchain-add-action')
    addBtn.props.onClick()
    assert.equal(dismissed, true)
  })
})
