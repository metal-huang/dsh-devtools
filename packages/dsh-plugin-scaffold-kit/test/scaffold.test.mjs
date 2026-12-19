import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  DEFAULT_TEMPLATE,
  SCAFFOLD_TEMPLATES,
  initScaffold,
  renderTemplate,
  scaffoldFiles,
} from '../src/index.mjs'

const files = scaffoldFiles({ name: '@local/demo', id: 'demo', slot: 'conversation.composer.dock' })

test('生成文件齐全（含 gate/preflight.mjs）', () => {
  for (const f of [
    'package.json',
    'index.js',
    'src/client.js',
    'build.mjs',
    'cordis.patch.yml',
    'gate/preflight.mjs',
  ]) {
    assert.ok(files[f], '缺少 ' + f)
  }
})

test('生成的 preflight 来自 gate-kit 真源：含 wrong-os 与 missing-current', () => {
  const s = files['gate/preflight.mjs']
  assert.match(s, /wrong-os/)
  assert.match(s, /missing-current/)
  assert.match(s, /NATIVE_RE/)
})

test('默认 private:true（安全默认）', () => {
  assert.match(files['package.json'], /"private": true/)
})

// initScaffold 落盘行为：临时目录一律 mkdtemp 建在系统 temp 下、带测试前缀，测试结束 rmSync 清理。
test('initScaffold 把骨架写进临时目录并返回清单', () => {
  const d = mkdtempSync(join(tmpdir(), 'scaffold-init-'))
  try {
    const r = initScaffold({
      dir: d,
      name: '@local/my-plugin',
      id: 'my-plugin',
      slot: 'conversation.composer.dock',
    })
    assert.equal(r.target, resolve(d))
    assert.ok(r.written.includes('package.json'))
    assert.ok(existsSync(join(d, 'package.json')))
    assert.ok(existsSync(join(d, 'src/client.js')))
    assert.ok(existsSync(join(d, 'gate/preflight.mjs')))
    assert.deepEqual(r.skipped, [])
  } finally {
    rmSync(d, { recursive: true, force: true })
  }
})

test('bundleId 由 name 推导，显式 id 优先', () => {
  const d1 = mkdtempSync(join(tmpdir(), 'scaffold-bid-'))
  const d2 = mkdtempSync(join(tmpdir(), 'scaffold-bid-'))
  try {
    assert.equal(initScaffold({ dir: d1, name: '@scope/my.plugin' }).bundleId, 'my-plugin')
    assert.equal(
      initScaffold({ dir: d2, name: '@scope/my.plugin', id: 'explicit-id' }).bundleId,
      'explicit-id',
    )
  } finally {
    rmSync(d1, { recursive: true, force: true })
    rmSync(d2, { recursive: true, force: true })
  }
})

test('目标已有 package.json 且未 force 时拒绝', () => {
  const d = mkdtempSync(join(tmpdir(), 'scaffold-reject-'))
  try {
    writeFileSync(join(d, 'package.json'), '{}\n')
    assert.throws(() => initScaffold({ dir: d, name: '@local/x' }), /已存在 package\.json/)
  } finally {
    rmSync(d, { recursive: true, force: true })
  }
})

test('已存在的文件默认跳过，force 时覆盖', () => {
  const d = mkdtempSync(join(tmpdir(), 'scaffold-skip-'))
  try {
    const sentinel = '// SENTINEL\n'
    writeFileSync(join(d, 'index.js'), sentinel)
    const r1 = initScaffold({ dir: d, name: '@local/x' })
    assert.ok(r1.skipped.includes('index.js'))
    assert.equal(readFileSync(join(d, 'index.js'), 'utf8'), sentinel)
    // 第二次带 force：package.json 已在、index.js 也在，应全部覆盖重写
    const r2 = initScaffold({ dir: d, name: '@local/x', force: true })
    assert.ok(r2.written.includes('index.js'))
    assert.notEqual(readFileSync(join(d, 'index.js'), 'utf8'), sentinel)
  } finally {
    rmSync(d, { recursive: true, force: true })
  }
})

test('生成的 e2e 配置默认频道是 chromium（与 install-browser 一致）', () => {
  assert.match(files['e2e.config.mjs'], /channel:\s*'chromium'/)
})

test('生成的 smoke spec 是真实 browser mock 闭环，不再有 expect(true) 假断言', () => {
  const spec = files['e2e/smoke.spec.mjs']
  assert.doesNotMatch(spec, /expect\(\s*true/, '不应再有 expect(true) 假断言')
  assert.match(spec, /mock/, '应使用 CLI 注入的 mock')
  assert.match(spec, /keyboard\.press\('Enter'\)/, '应通过 Enter 发送')
  assert.match(spec, /requests/, '应断言 mock 收到请求')
  assert.match(spec, /data-dsh-plugin="demo"/, 'UI 模板 E2E 应包含插件专属元素断言')
})

test('renderTemplate 支持全部 3 套 DSH 0.3 模板且默认 host-tool 零前端依赖', () => {
  assert.equal(DEFAULT_TEMPLATE, 'host-tool')
  assert.deepEqual([...SCAFFOLD_TEMPLATES], ['host-tool', 'ui-panel', 'fullstack'])
  const host = renderTemplate({ name: '@local/h-demo' })
  assert.equal(host.hasClient, false)
  assert.equal(host.files['client.js'], undefined)
  assert.ok(host.files['src/service.mjs'])
  assert.ok(host.files['icon.svg'])
  assert.ok(host.files['locale/zh.json'])
  assert.throws(() => renderTemplate({ template: 'unknown-tpl' }), /Unsupported template/)
})

test('全部 3 套模板落盘后，各自自带的 node:test 插件专属单测均直接通过且可直接重建 client.js', () => {
  for (const tpl of SCAFFOLD_TEMPLATES) {
    const dir = mkdtempSync(join(tmpdir(), `scaffold-tpl-${tpl}-`))
    try {
      const r = initScaffold({
        dir,
        name: `@local/sample-${tpl}`,
        template: tpl,
        includeE2e: false,
      })
      assert.equal(r.template, tpl)
      const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
      assert.equal(pkg.private, true)
      assert.equal(pkg.scripts?.postinstall, undefined)
      if (tpl !== 'host-tool') {
        assert.ok(existsSync(join(dir, 'client.js')), `${tpl} 应预生成可运行 client.js`)
        const clientText = readFileSync(join(dir, 'client.js'), 'utf8')
        assert.doesNotMatch(clientText, /dsh-client-ui-primitives/, '严禁运行时依赖 primitives')
        assert.match(clientText, /--dsw-alias-/, '应使用官方 --dsw-alias-* 主题变量')
        const b = spawnSync(process.execPath, [join(dir, 'build.mjs')], {
          cwd: dir,
          encoding: 'utf8',
        })
        assert.equal(b.status, 0, `${tpl} build.mjs 失败: ${b.stderr}`)
      }
      const t = spawnSync(process.execPath, ['--test', join(dir, 'test', 'plugin.test.mjs')], {
        cwd: dir,
        encoding: 'utf8',
      })
      assert.equal(t.status, 0, `${tpl} 模板自带单测失败:\n${t.stdout}\n${t.stderr}`)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})
