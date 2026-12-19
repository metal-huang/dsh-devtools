import assert from 'node:assert/strict'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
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
  resolveE2eCliBin,
  runVerify,
} from '../src/index.mjs'
import {
  buildCleanBundleFixture,
  captureCli,
  makeMockFetch,
  withTempDir,
  writeStubDshCli,
} from './_helpers.mjs'

const PKG_DIR = dirname(dirname(fileURLToPath(import.meta.url)))
const REPO_ROOT = dirname(dirname(PKG_DIR))

describe('Dev Verify (V0 static, V1 unit, V2 one-shot worker load probe + negative proofs)', () => {
  it('separates plugin declared engines.dsh compat from toolchain compat and evaluates full comparator ranges (P1-8)', async () => {
    await withTempDir('tc-compat-', (dir) => {
      const checkRange = (range, runtimeVer) => {
        writeFileSync(
          join(dir, 'package.json'),
          JSON.stringify({ name: 'demo', version: '0.1.0', engines: { dsh: range } }),
        )
        return evaluatePluginDeclaredCompat(dir, runtimeVer).status
      }
      assert.equal(checkRange('>=0.3.0', '0.3.1'), 'passed')
      assert.equal(checkRange('>=0.3.0', '0.2.2'), 'failed')
      assert.equal(checkRange('>=0.3.0', null), 'unknown')
      assert.equal(checkRange('>=0.2.0 <0.3.0', '0.3.0'), 'failed')
      assert.equal(checkRange('^0.3.0', '0.3.1'), 'passed')
      assert.equal(checkRange('>=0.2.2-rc.5', '0.3.0-rc.4'), 'passed')
      assert.equal(checkRange('>=0.3.0', '0.3.0-rc.4'), 'failed')
      assert.equal(checkRange('>=0.2.0 <0.2.5 || ^0.3.0', '0.3.1'), 'passed')
      assert.equal(checkRange('~0.3.0', '0.4.0'), 'failed')
      // Incomplete-version SemVer comparators (P1-R2-4)
      assert.equal(checkRange('0.3', '0.3.2'), 'passed')
      assert.equal(checkRange('>0.3', '0.3.2'), 'failed')
      assert.equal(checkRange('>0.3', '0.4.0'), 'passed')
      assert.equal(checkRange('^0', '0.3.2'), 'passed')
      assert.equal(checkRange('<=0.3', '0.3.9'), 'passed')
      assert.equal(checkRange('<=0.3', '0.4.0'), 'failed')
      assert.equal(checkRange('1', '1.5.0'), 'passed')
      assert.equal(checkRange('1', '2.0.0'), 'failed')
      assert.equal(checkRange('^0.0', '0.0.5'), 'passed')
      assert.equal(checkRange('^0.0', '0.1.0'), 'failed')
      assert.equal(checkRange('not-a-semver', '0.3.0'), 'unknown')
    })
  })

  it('passes V0 + V1 and reports partial V2 without dsh CLI, and FAILS loudly on broken plugin (negative proof)', async () => {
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
      assert.equal(report.ok, false)
      assert.equal(report.status, 'partial')
      assert.equal(report.results.static.status, 'passed')
      assert.equal(report.results.unit.status, 'passed')
      assert.equal(report.results.load.status, 'partial')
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
      const stubPath = writeStubDshCli(root, 'fake-dsh', {
        version: '0.3.0-rc.4',
        dumpStdout: JSON.stringify([{ id: 'dsh-probe-demo:main', name: 'dsh-probe-demo' }]),
      })

      const report = await runVerify({
        dir: demoDir,
        stages: ['static', 'load'],
        dshCli: stubPath,
      })
      assert.equal(report.ok, true)
      assert.equal(report.status, 'passed')
      assert.equal(report.results.static.declaredCompat.status, 'passed')
      assert.equal(report.results.load.status, 'passed')
      assert.equal(report.results.load.layers.runtime.status, 'passed')
      assert.equal(report.results.load.layers.plugin.expectedRowFound, true)
      assert.equal(report.results.load.layers.plugin.profileCheck.status, 'passed')
      assert.equal(report.results.load.layers.plugin.profileCheck.expectedRowFound, true)
      assert.equal(report.results.load.layers.plugin.profileCheck.diagnoseIssueCount, 0)
      assert.equal(report.results.load.cleanup.status, 'passed')
    })
  })
})

describe('Verify regressions: E2E bin resolution, partial status, IPC noise, disposer fail & lock recovery (P0/P1)', () => {
  it('resolves real workspace dsh-plugin-e2e bin without ./package.json export and matches planVerification (P0-1)', async () => {
    const realE2eDir = join(REPO_ROOT, 'packages', 'dsh-plugin-e2e')
    const realE2ePkg = JSON.parse(readFileSync(join(realE2eDir, 'package.json'), 'utf8'))
    assert.equal(
      Object.hasOwn(realE2ePkg.exports || {}, './package.json'),
      false,
      'precondition: dsh-plugin-e2e must not export ./package.json',
    )

    await withTempDir('tc-e2e-bin-', (root) => {
      const dir = join(root, 'plugin-with-e2e')
      mkdirSync(join(dir, 'node_modules'), { recursive: true })
      writeFileSync(
        join(dir, 'package.json'),
        JSON.stringify({ name: 'dsh-e2e-res-demo', version: '0.1.0' }) + '\n',
      )
      writeFileSync(join(dir, 'dsh-e2e.config.mjs'), 'export default { plugin: "." }\n')
      symlinkSync(
        realE2eDir,
        join(dir, 'node_modules', 'dsh-plugin-e2e'),
        process.platform === 'win32' ? 'junction' : 'dir',
      )

      const resolved = resolveE2eCliBin(dir)
      assert.equal(resolved.resolvable, true)
      assert.equal(resolved.source, 'target-workspace')
      assert.ok(resolved.binPath && existsSync(resolved.binPath))
      assert.equal(
        realpathSync(resolved.binPath),
        realpathSync(join(realE2eDir, 'bin', 'dsh-plugin-e2e.mjs')),
      )

      const plan = planVerification({ dir, stages: ['e2e'], dshCli: '__nonexistent_dsh__' })
      assert.equal(plan.stages.e2e.e2ePackageAvailable, resolved.resolvable)
      assert.equal(plan.stages.e2e.ready, true)
      assert.equal(plan.stages.e2e.e2eConfig, 'dsh-e2e.config.mjs')
    })
  })

  it('returns status=partial, ok=false, and CLI exit code 1 for static+e2e(unsupported) and static+unit(skipped) (P0-2)', async () => {
    await withTempDir('tc-partial-', async (root) => {
      const dir = join(root, 'partial-demo')
      applyCreate({
        dir,
        name: 'dsh-partial-demo',
        template: 'host-tool',
        profile: 'minimal',
      })

      // 1. static passed + e2e unsupported
      const e2eRep = await runVerify({
        dir,
        stages: ['static', 'e2e'],
        dshCli: '__nonexistent_dsh__',
      })
      assert.equal(e2eRep.results.static.status, 'passed')
      assert.equal(e2eRep.results.e2e.status, 'unsupported')
      assert.equal(e2eRep.status, 'partial')
      assert.equal(e2eRep.ok, false)

      const cliE2e = await captureCli([
        'verify',
        '--dir',
        dir,
        '--e2e',
        '--dsh',
        '__nonexistent_dsh__',
        '--json',
      ])
      assert.equal(cliE2e.code, 1)
      const cliE2eJson = JSON.parse(cliE2e.stdout)
      assert.equal(cliE2eJson.status, 'partial')
      assert.equal(cliE2eJson.ok, false)

      // 2. static passed + unit skipped
      rmSync(join(dir, 'test'), { recursive: true, force: true })
      const unitRep = await runVerify({
        dir,
        stages: ['static', 'unit'],
        dshCli: '__nonexistent_dsh__',
      })
      assert.equal(unitRep.results.static.status, 'passed')
      assert.equal(unitRep.results.unit.status, 'skipped')
      assert.equal(unitRep.status, 'partial')
      assert.equal(unitRep.ok, false)

      const cliUnit = await captureCli([
        'verify',
        '--dir',
        dir,
        '--unit',
        '--dsh',
        '__nonexistent_dsh__',
        '--json',
      ])
      assert.equal(cliUnit.code, 1)
      const cliUnitJson = JSON.parse(cliUnit.stdout)
      assert.equal(cliUnitJson.status, 'partial')
      assert.equal(cliUnitJson.ok, false)
    })
  })
})

describe('Verify resilience: IPC stdout noise, disposer fail, V2 runtime & lock recovery (P1-5, P1-6, P1-7)', () => {
  it('survives plugin stdout noise via IPC, fails V2 on disposer throw & non-zero dump, and marks missing dsh CLI partial (P1-5 & P1-7)', async () => {
    await withTempDir('tc-ipc-v2-', async (root) => {
      const dir = join(root, 'noisy-demo')
      applyCreate({
        dir,
        name: 'dsh-noisy-demo',
        template: 'host-tool',
        profile: 'minimal',
      })

      const okStub = writeStubDshCli(root, 'dsh-ok', {
        version: '0.3.0-rc.4',
        dumpStdout: '# == dsh-noisy-demo\n- id: dsh-noisy-demo:main\n  name: dsh-noisy-demo',
      })
      const failDumpStub = writeStubDshCli(root, 'dsh-fail-dump', {
        version: '0.3.0-rc.4',
        dumpStdout: 'partial output',
        dumpStderr: 'fatal dump failure',
        dumpExitCode: 2,
      })

      // 1. Noisy console.log + process.stdout.write inside apply() must not corrupt IPC report
      writeFileSync(
        join(dir, 'index.js'),
        [
          "export const name = 'dsh-noisy-demo'",
          'export function apply(ctx) {',
          "  console.log('STDOUT_NOISE_BEFORE_IPC {invalid-json')",
          "  process.stdout.write('RAW_STDOUT_NOISE\\n')",
          "  ctx.tools?.register({ name: 'noisy_demo_tool' })",
          '}',
          '',
        ].join('\n'),
      )
      const noisyRep = await runVerify({ dir, stages: ['static', 'load'], dshCli: okStub })
      assert.equal(noisyRep.ok, true)
      assert.equal(noisyRep.status, 'passed')
      assert.equal(noisyRep.results.load.status, 'passed')
      assert.equal(noisyRep.results.load.layers.plugin.hostActivated, true)
      assert.equal(noisyRep.results.load.layers.plugin.expectedRowFound, true)
      assert.ok(noisyRep.results.load.layers.plugin.registeredTools.includes('noisy_demo_tool'))

      // 2. Without dsh CLI -> V2 partial / ok=false
      const noCliRep = await runVerify({ dir, stages: ['load'], dshCli: '__nonexistent_dsh__' })
      assert.equal(noCliRep.ok, false)
      assert.equal(noCliRep.status, 'partial')
      assert.equal(noCliRep.results.load.status, 'partial')
      assert.equal(noCliRep.results.load.layers.runtime.status, 'unsupported')
      assert.equal(noCliRep.results.load.layers.plugin.expectedRowFound, 'unknown')

      // 3. Non-zero dump exit code -> V2 failed
      const badDumpRep = await runVerify({ dir, stages: ['load'], dshCli: failDumpStub })
      assert.equal(badDumpRep.ok, false)
      assert.equal(badDumpRep.status, 'failed')
      assert.equal(badDumpRep.results.load.status, 'failed')
      assert.equal(badDumpRep.results.load.layers.runtime.status, 'failed')
      assert.equal(badDumpRep.results.load.layers.plugin.profileCheck.status, 'failed')
      assert.equal(badDumpRep.results.load.cleanup.status, 'passed')

      // 4. Throwing Host disposer -> V2 MUST fail
      writeFileSync(
        join(dir, 'index.js'),
        [
          "export const name = 'dsh-noisy-demo'",
          'export function apply(ctx) {',
          "  ctx.effect(() => () => { throw new Error('disposer exploded') })",
          '}',
          '',
        ].join('\n'),
      )
      const dispRep = await runVerify({ dir, stages: ['load'], dshCli: okStub })
      assert.equal(dispRep.ok, false)
      assert.equal(dispRep.status, 'failed')
      assert.equal(dispRep.results.load.status, 'failed')
      assert.equal(dispRep.results.load.layers.plugin.disposedCleanly, false)
      assert.match(
        dispRep.results.load.layers.plugin.error,
        /Host disposer failed: disposer exploded/,
      )
    })
  })

  it('enforces exact structural matching for V2 expectedRowFound on empty, lookalike, and unstructured dumps (P1-R2-1)', async () => {
    await withTempDir('tc-exact-row-', async (root) => {
      const dir = join(root, 'demo')
      applyCreate({ dir, name: 'demo', template: 'host-tool', profile: 'minimal' })

      // 1. Empty config array [] -> expectedRowFound=false, profileCheck=failed, V2=failed
      const emptyStub = writeStubDshCli(root, 'dsh-empty', { dumpStdout: '[]' })
      const emptyRep = await runVerify({ dir, stages: ['load'], dshCli: emptyStub })
      assert.equal(emptyRep.ok, false)
      assert.equal(emptyRep.status, 'failed')
      assert.equal(emptyRep.results.load.status, 'failed')
      assert.equal(emptyRep.results.load.layers.plugin.expectedRowFound, false)
      assert.equal(emptyRep.results.load.layers.plugin.profileCheck.status, 'failed')

      // 2. Lookalike package name demo-extra -> must NOT substring-match demo -> failed
      const extraStub = writeStubDshCli(root, 'dsh-extra', {
        dumpStdout: JSON.stringify([{ id: 'demo-extra:main', name: 'demo-extra' }]),
      })
      const extraRep = await runVerify({ dir, stages: ['load'], dshCli: extraStub })
      assert.equal(extraRep.ok, false)
      assert.equal(extraRep.status, 'failed')
      assert.equal(extraRep.results.load.status, 'failed')
      assert.equal(extraRep.results.load.layers.plugin.expectedRowFound, false)
      assert.equal(extraRep.results.load.layers.plugin.profileCheck.status, 'failed')

      // 3. Unstructured / non-plugin JSON {"ok":true} -> expectedRowFound='unknown', V2='partial', ok=false
      const okObjStub = writeStubDshCli(root, 'dsh-ok-obj', { dumpStdout: '{"ok":true}' })
      const okObjRep = await runVerify({ dir, stages: ['load'], dshCli: okObjStub })
      assert.equal(okObjRep.ok, false)
      assert.equal(okObjRep.status, 'partial')
      assert.equal(okObjRep.results.load.status, 'partial')
      assert.equal(okObjRep.results.load.layers.plugin.expectedRowFound, 'unknown')
      assert.equal(okObjRep.results.load.layers.plugin.profileCheck.status, 'unknown')

      // 4. Exact structured plugin row JSON -> expectedRowFound=true, V2=passed, ok=true
      const exactStub = writeStubDshCli(root, 'dsh-exact', {
        dumpStdout: JSON.stringify([{ id: 'demo:main', name: 'demo' }]),
      })
      const exactRep = await runVerify({ dir, stages: ['load'], dshCli: exactStub })
      assert.equal(exactRep.ok, true)
      assert.equal(exactRep.status, 'passed')
      assert.equal(exactRep.results.load.status, 'passed')
      assert.equal(exactRep.results.load.layers.plugin.expectedRowFound, true)
      assert.equal(exactRep.results.load.layers.plugin.profileCheck.status, 'passed')
    })
  })

  it('waits for worker exit before releasing per-project lock on cancellation and timeout so immediate rerun succeeds (P1-6)', async () => {
    await withTempDir('tc-lock-recover-', async (root) => {
      const dir = join(root, 'lock-demo')
      applyCreate({
        dir,
        name: 'dsh-lock-demo',
        template: 'host-tool',
        profile: 'minimal',
      })

      const pidFile = join(root, 'slow-unit.pid')
      const slowTest = [
        "import { writeFileSync } from 'node:fs'",
        "import { it } from 'node:test'",
        `it('sleeps', async () => { writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); await new Promise((r) => setTimeout(r, 15000)) })`,
        '',
      ].join('\n')
      writeFileSync(join(dir, 'test', 'plugin.test.mjs'), slowTest)

      // 1. Cancellation path: verify lock blocks concurrent run, then abort releases lock cleanly after exit
      const ac = new AbortController()
      const firstRun = runVerify({ dir, stages: ['unit'], signal: ac.signal, timeoutMs: 15000 })
      const waitDeadline = Date.now() + 5000
      while (!existsSync(pidFile) && Date.now() < waitDeadline) {
        await new Promise((r) => setTimeout(r, 30))
      }
      assert.ok(existsSync(pidFile), 'slow unit test worker must start before abort')
      await assert.rejects(
        () => runVerify({ dir, stages: ['unit'], timeoutMs: 5000 }),
        /already running/,
      )
      ac.abort(new Error('cancel verify'))
      await assert.rejects(firstRun, (err) => err?.name === 'AbortError')

      const childPid = Number(readFileSync(pidFile, 'utf8').trim())
      let aliveAfterAbort = false
      try {
        process.kill(childPid, 0)
        aliveAfterAbort = true
      } catch {}
      assert.equal(aliveAfterAbort, false, `worker child pid ${childPid} must exit before unlock`)

      writeFileSync(
        join(dir, 'test', 'plugin.test.mjs'),
        "import assert from 'node:assert/strict'\nimport { it } from 'node:test'\nit('fast', () => assert.ok(true))\n",
      )
      const immediateAfterAbort = await runVerify({ dir, stages: ['unit'], timeoutMs: 10000 })
      assert.equal(immediateAfterAbort.ok, true)
      assert.equal(immediateAfterAbort.status, 'passed')

      // 2. Timeout path: coordinator kills hanging worker, awaits close, unlocks, immediate rerun succeeds
      writeFileSync(
        join(dir, 'index.js'),
        'export async function apply() { await new Promise((r) => setTimeout(r, 30000)) }\n',
      )
      await assert.rejects(
        () =>
          runVerify({
            dir,
            stages: ['load'],
            dshCli: '__nonexistent_dsh__',
            timeoutMs: 100,
          }),
        (err) => err?.code === 'ETIMEDOUT',
      )

      const okStub = writeStubDshCli(root, 'dsh-timeout-ok', {
        version: '0.3.0-rc.4',
        dumpStdout: JSON.stringify([{ id: 'dsh-lock-demo:main', name: 'dsh-lock-demo' }]),
      })
      writeFileSync(
        join(dir, 'index.js'),
        "export const name = 'dsh-lock-demo'\nexport function apply(ctx) { ctx.tools?.register({ name: 'lock_ok_tool' }) }\n",
      )
      const immediateAfterTimeout = await runVerify({
        dir,
        stages: ['load'],
        dshCli: okStub,
        timeoutMs: 15000,
      })
      assert.equal(immediateAfterTimeout.ok, true)
      assert.equal(immediateAfterTimeout.status, 'passed')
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

function findNodeByTestId(node, testId) {
  if (!node || typeof node !== 'object') return null
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = findNodeByTestId(child, testId)
      if (hit) return hit
    }
    return null
  }
  if (node.props?.['data-testid'] === testId) return node
  return findNodeByTestId(node.children || [], testId)
}

function createStatefulVmClient(routes) {
  const code = readFileSync(join(PKG_DIR, 'client.js'), 'utf8')
  let loaded = null
  const states = []
  const refs = []
  const effectDeps = []
  const cleanups = []
  let sIdx = 0
  let rIdx = 0
  let eIdx = 0
  let pendingEffects = []

  const fakeReact = {
    createElement(type, props, ...children) {
      return { type, props: props || {}, children }
    },
    useState(init) {
      const idx = sIdx++
      if (!(idx in states)) states[idx] = typeof init === 'function' ? init() : init
      return [
        states[idx],
        (val) => {
          states[idx] = typeof val === 'function' ? val(states[idx]) : val
        },
      ]
    },
    useRef(init) {
      const idx = rIdx++
      if (!(idx in refs)) refs[idx] = { current: init }
      return refs[idx]
    },
    useEffect(fn, deps) {
      const idx = eIdx++
      const prev = effectDeps[idx]
      const changed =
        !prev || !deps || prev.length !== deps.length || deps.some((d, i) => !Object.is(d, prev[i]))
      if (changed) {
        effectDeps[idx] = deps ? [...deps] : null
        pendingEffects.push({ idx, fn })
      }
    },
  }

  const routeFetch = async (url, init = {}) => {
    const pathname = new URL(String(url)).pathname
    const route = routes.get(pathname)
    if (!route)
      return new Response(JSON.stringify({ ok: false, error: 'not found' }), { status: 404 })
    return route.fetch(new Request(String(url), init))
  }

  vm.runInNewContext(code, {
    window: { __ModuleLoader__: { load: (entry) => (loaded = entry) } },
    document: { baseURI: 'http://127.0.0.1/' },
    URL,
    AbortController,
    Request,
    Response,
    fetch: routeFetch,
  })

  const slotRegs = new Map()
  const mod = loaded.factory((id) => (id === 'react' ? fakeReact : null))
  mod.apply({
    effect(fn) {
      if (typeof fn === 'function') fn()
    },
    locale: { register: () => () => {}, bind: () => (k) => k },
    slots: {
      inject: (_n, fn) => fn(),
      register: (meta, Comp) => slotRegs.set(meta.name, Comp),
    },
  })

  return {
    resetHooks() {
      for (const c of cleanups) if (typeof c === 'function') c()
      states.length = 0
      refs.length = 0
      effectDeps.length = 0
      cleanups.length = 0
    },
    render(slotName, props) {
      sIdx = 0
      rIdx = 0
      eIdx = 0
      pendingEffects = []
      const tree = slotRegs.get(slotName)(props)
      for (const ef of pendingEffects) {
        if (typeof cleanups[ef.idx] === 'function') cleanups[ef.idx]()
        cleanups[ef.idx] = ef.fn()
      }
      return tree
    },
  }
}

async function flushMicrotasks() {
  for (let i = 0; i < 6; i += 1) await new Promise((r) => setTimeout(r, 10))
}

describe('Scoped npm audit -> ToolchainService cache -> zero-scan overview -> VM client exact install (P0-3 & P2-3)', () => {
  it('audits scoped @scope/demo-plugin (unpinned & pinned), hits cached overview with zero workspace scans, and passes exact install spec on click', async () => {
    await withTempDir('tc-scoped-ui-', async (ws) => {
      const scopedName = '@scope/demo-plugin'
      const {
        pkg: scopedPkg,
        tgz,
        tarballUrl: tgzUrl,
      } = buildCleanBundleFixture(scopedName, '1.2.3')
      const mockFetch = makeMockFetch({
        packuments: {
          [scopedName]: {
            'dist-tags': { latest: '1.2.3' },
            versions: { '1.2.3': { ...scopedPkg, dist: { tarball: tgzUrl, unpackedSize: 256 } } },
          },
        },
        tarballs: { [tgzUrl]: tgz },
      })

      let workspaceScanCount = 0
      const service = createToolchainService({
        allowedWorkspaces: [],
        getAuthorizedWorkspaces: () => {
          workspaceScanCount += 1
          return [ws]
        },
        fetchImpl: mockFetch,
      })

      const routes = new Map()
      const disposeRoutes = registerConnectionRoutes(
        {
          connection: {
            fetch: {
              register(def) {
                routes.set(def.path, def)
                return () => routes.delete(def.path)
              },
            },
          },
        },
        service,
      )

      try {
        // 1. Direct ToolchainService.auditPackage on unpinned and pinned scoped specs
        const unpinned = await service.auditPackage({ packageSpec: scopedName })
        assert.equal(unpinned.ok, true)
        assert.equal(unpinned.source, 'registry')
        assert.equal(unpinned.packageName, scopedName)
        assert.equal(unpinned.resolvedVersion, '1.2.3')
        assert.equal(unpinned.resolvedSpec, `${scopedName}@1.2.3`)

        const pinned = await service.auditPackage({ packageSpec: `${scopedName}@1.2.3` })
        assert.equal(pinned.ok, true)
        assert.equal(pinned.packageName, scopedName)
        assert.equal(pinned.resolvedVersion, '1.2.3')
        assert.equal(pinned.resolvedSpec, `${scopedName}@1.2.3`)

        // 2. overview({ cachedPackage }) returns cached audit with ZERO workspace scans
        workspaceScanCount = 0
        const cachedRes = await routes.get(CONNECTION_ROUTES.overview).fetch(
          new Request('http://127.0.0.1/api/dsh-plugin-toolchain/overview', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ cachedPackage: scopedName }),
          }),
        )
        assert.equal(cachedRes.status, 200)
        const cachedBody = await cachedRes.json()
        assert.equal(cachedBody.ok, true)
        assert.equal(cachedBody.cachedAudit.packageName, scopedName)
        assert.equal(cachedBody.cachedAudit.resolvedVersion, '1.2.3')
        assert.equal(cachedBody.cachedAudit.resolvedSpec, `${scopedName}@1.2.3`)
        assert.equal(workspaceScanCount, 0, 'cachedPackage overview must not scan workspaces')

        // 3. VM-render client.js PluginToolsTab -> audit -> exact-version install button & click contract
        const vmClient = createStatefulVmClient(routes)
        const installCalls = []
        const tabProps = { t: (k) => k, install: (arg) => installCalls.push(arg) }

        let tree = vmClient.render('plugins.tab', tabProps)
        await flushMicrotasks()
        tree = vmClient.render('plugins.tab', tabProps)

        const inputNode = findNodeByTestId(tree, 'toolchain-audit-input')
        assert.ok(inputNode, 'audit input must exist')
        inputNode.props.onChange({ target: { value: scopedName } })
        tree = vmClient.render('plugins.tab', tabProps)

        const auditBtn = findNodeByTestId(tree, 'toolchain-audit-btn')
        assert.ok(auditBtn, 'audit button must exist')
        assert.equal(auditBtn.props.disabled, false)
        auditBtn.props.onClick()
        await flushMicrotasks()
        tree = vmClient.render('plugins.tab', tabProps)

        assert.ok(findNodeByTestId(tree, 'toolchain-audit-result'), 'audit result card must render')
        const installBtn = findNodeByTestId(tree, 'toolchain-install-exact')
        assert.ok(installBtn, 'exact-version install button must render for audited registry pkg')
        assert.equal(installCalls.length, 0, 'props.install must NOT be called before user click')

        installBtn.props.onClick()
        assert.equal(installCalls.length, 1)
        assert.deepEqual(
          { ...installCalls[0] },
          {
            spec: '@scope/demo-plugin@1.2.3',
            title: '@scope/demo-plugin',
            version: '1.2.3',
          },
        )

        // 4. Detail section reads cache via overview({ cachedPackage }) with zero workspace scans
        vmClient.resetHooks()
        workspaceScanCount = 0
        const detailProps = {
          subject: { kind: 'bundle', pkg: { name: scopedName, version: '1.2.3', official: false } },
          t: (k) => k,
        }
        let detailTree = vmClient.render('plugins.detail.section', detailProps)
        await flushMicrotasks()
        detailTree = vmClient.render('plugins.detail.section', detailProps)
        assert.ok(
          findNodeByTestId(detailTree, 'toolchain-audit-result'),
          'detail section should hydrate cached audit result',
        )
        assert.equal(workspaceScanCount, 0, 'detail section cache read must not scan workspaces')
        vmClient.resetHooks()
      } finally {
        disposeRoutes()
      }
    })
  })
})
