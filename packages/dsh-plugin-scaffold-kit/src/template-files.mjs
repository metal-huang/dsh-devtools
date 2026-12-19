// 纯渲染模块：生成符合 DSH 0.3 规范的三类插件模板文件（零磁盘副作用）。
// 约束：零 @deepseek-ai/dsh-client-ui-primitives 运行时依赖、仅用 --dsw-alias-* 主题变量、
// 创建即带可运行 client.js（与 build.mjs 共用同一生成规则）、自带插件专属功能断言。

import { renderPreflightScript } from 'dsh-plugin-gate-kit'

const GENERATED_CLIENT_HEADER =
  '// GENERATED from src/client.js by build.mjs — edit src/client.js and run `pnpm run build`.\n'

export function renderIconSvg(title) {
  const safe = String(title || 'DSH Plugin').replace(/[<>&"]/g, '')
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" role="img" aria-label="${safe}">`,
    '  <rect x="6" y="6" width="52" height="52" rx="14" fill="#1f4d7a" />',
    '  <path d="M22 24h20M22 32h14M22 40h18" stroke="#f8fafc" stroke-width="4" stroke-linecap="round" />',
    '</svg>',
    '',
  ].join('\n')
}

export function renderLocales(name, bundleId) {
  const en = {
    title: name,
    description: `DSH plugin ${name} (${bundleId}).`,
    panelTitle: `${bundleId} status`,
    actionLabel: 'Inspect sample',
    emptyHint: 'Ready.',
  }
  const zh = {
    title: name,
    description: `DSH 插件 ${name}（${bundleId}）。`,
    panelTitle: `${bundleId} 状态`,
    actionLabel: '运行示例检查',
    emptyHint: '就绪。',
  }
  return {
    'locale/en.json': JSON.stringify(en, null, 2) + '\n',
    'locale/zh.json': JSON.stringify(zh, null, 2) + '\n',
  }
}

export function renderBuildScript() {
  return [
    '// 无打包构建：将可读源码 src/client.js 同步为包根 client.js，并加 GENERATED 头。',
    "import { readFileSync, writeFileSync } from 'node:fs'",
    "const src = readFileSync(new URL('./src/client.js', import.meta.url), 'utf8')",
    `const header = ${JSON.stringify(GENERATED_CLIENT_HEADER)}`,
    "writeFileSync(new URL('./client.js', import.meta.url), header + src)",
    "console.log('built client.js')",
    '',
  ].join('\n')
}

export function renderSharedService(bundleId) {
  return [
    `// ${bundleId} 核心纯业务逻辑（Host 服务、Agent Tool 与 Client API 共用同一实现）。`,
    'export function analyzeTextMetrics(input = {}) {',
    "  const text = typeof input?.text === 'string' ? input.text : ''",
    '  const lines = text.length === 0 ? 0 : text.split(/\\r?\\n/).length',
    '  const words = text.trim().length === 0 ? 0 : text.trim().split(/\\s+/).length',
    '  return {',
    '    ok: true,',
    `    plugin: ${JSON.stringify(bundleId)},`,
    '    chars: text.length,',
    '    words,',
    '    lines,',
    '  }',
    '}',
    '',
  ].join('\n')
}

export function renderHostToolIndex(name, bundleId, { withConnectionRoute = false } = {}) {
  const toolName = `${bundleId.replace(/[^a-z0-9]+/gi, '_').toLowerCase()}_analyze_text`
  const routePath = `/api/${bundleId}/analyze`
  const routeBlock = withConnectionRoute
    ? [
        '',
        '  // One operation, two callers: Client UI calls the same analyzeTextMetrics via owner-scoped Fetch route.',
        "  attachOptional(ctx, 'connection', (scope) => {",
        "    if (typeof scope?.connection?.fetch?.register !== 'function') return undefined",
        '    return scope.connection.fetch.register({',
        `      path: ${JSON.stringify(routePath)},`,
        "      methods: ['POST'],",
        "      requestBody: 'buffered',",
        '      async fetch(request) {',
        '        const body = await request.json().catch(() => ({}))',
        '        const result = analyzeTextMetrics(body)',
        "        return new Response(JSON.stringify(result), { status: 200, headers: { 'content-type': 'application/json' } })",
        '      },',
        '    })',
        '  })',
      ]
    : []

  return [
    `import { analyzeTextMetrics } from './src/service.mjs'`,
    '',
    `export const name = ${JSON.stringify(name)}`,
    'export const inject = []',
    `export const TOOL_NAME = ${JSON.stringify(toolName)}`,
    ...(withConnectionRoute ? [`export const ROUTE_PATH = ${JSON.stringify(routePath)}`] : []),
    '',
    'function attachOptional(ctx, service, mount) {',
    "  if (!ctx || typeof ctx !== 'object') return",
    "  if (typeof ctx.inject === 'function') {",
    '    ctx.inject([service], (scope) => mount(scope))',
    '    return',
    '  }',
    '  if (ctx[service]) mount(ctx)',
    '}',
    '',
    'export function apply(ctx) {',
    "  attachOptional(ctx, 'tools', (scope) => {",
    "    if (typeof scope?.tools?.register !== 'function') return undefined",
    '    return scope.tools.register({',
    '      name: TOOL_NAME,',
    `      description: 'Compute character, word, and line metrics for a text snippet (${bundleId}).',`,
    '      inputSchema: {',
    "        type: 'object',",
    '        additionalProperties: false,',
    "        properties: { text: { type: 'string', description: 'Text to analyze.' } },",
    "        required: ['text'],",
    '      },',
    '      async execute(args) {',
    '        return analyzeTextMetrics(args)',
    '      },',
    '    })',
    '  })',
    ...routeBlock,
    '}',
    '',
    'export { analyzeTextMetrics }',
    '',
  ].join('\n')
}

export function renderClientSource(name, bundleId, slot, { apiRoute = null } = {}) {
  const ns = bundleId.replace(/[^a-z0-9]+/gi, '_')
  const routeSnippet = apiRoute
    ? [
        `      const [metrics, setMetrics] = React.useState(null)`,
        `      const [busy, setBusy] = React.useState(false)`,
        `      const runSample = () => {`,
        `        setBusy(true)`,
        `        fetch(${JSON.stringify(apiRoute)}, {`,
        `          method: 'POST',`,
        `          credentials: 'same-origin',`,
        `          headers: { 'content-type': 'application/json' },`,
        `          body: JSON.stringify({ text: 'hello dsh plugin' }),`,
        `        })`,
        `          .then((r) => (r.ok ? r.json() : null))`,
        `          .then((data) => { if (data) setMetrics(data) })`,
        `          .catch(() => {})`,
        `          .finally(() => setBusy(false))`,
        `      }`,
      ]
    : []

  const buttonRow = apiRoute
    ? [
        `        h('button', {`,
        `          type: 'button',`,
        `          disabled: busy,`,
        `          onClick: runSample,`,
        `          'data-testid': ${JSON.stringify(`${bundleId}-action`)},`,
        `          style: {`,
        `            marginLeft: '8px',`,
        `            padding: '2px 8px',`,
        `            borderRadius: '4px',`,
        `            border: '1px solid var(--dsw-alias-border-default, #cbd5e1)',`,
        `            background: 'var(--dsw-alias-bg-secondary, transparent)',`,
        `            color: 'var(--dsw-alias-text-primary, inherit)',`,
        `            cursor: 'pointer',`,
        `            fontSize: '12px',`,
        `          },`,
        `        }, busy ? '...' : labelAction),`,
        `        metrics ? h('span', { 'data-testid': ${JSON.stringify(`${bundleId}-result`)}, style: { marginLeft: '8px', opacity: 0.85 } },`,
        `          metrics.words + 'w / ' + metrics.chars + 'c') : null,`,
      ]
    : []

  return [
    'window.__ModuleLoader__.load({',
    `  id: ${JSON.stringify(name)},`,
    '  factory(require) {',
    "    const React = require('react')",
    '    const h = React.createElement',
    `    const NS = ${JSON.stringify(ns)}`,
    '    function PanelWidget(props) {',
    `      const t = props && typeof props.t === 'function' ? props.t : (k) => k`,
    `      const labelTitle = t('panelTitle') || ${JSON.stringify(`${bundleId} status`)}`,
    `      const labelAction = t('actionLabel') || 'Inspect sample'`,
    ...routeSnippet,
    "      return h('div', {",
    `        'data-dsh-plugin': ${JSON.stringify(bundleId)},`,
    `        role: 'region',`,
    `        'aria-label': labelTitle,`,
    '        style: {',
    "          display: 'inline-flex',",
    "          alignItems: 'center',",
    "          gap: '6px',",
    "          padding: '4px 10px',",
    "          borderRadius: '6px',",
    "          border: '1px solid var(--dsw-alias-border-subtle, #e2e8f0)',",
    "          background: 'var(--dsw-alias-bg-elevated, transparent)',",
    "          color: 'var(--dsw-alias-text-primary, inherit)',",
    "          fontSize: '12px',",
    '        },',
    '      },',
    `        h('span', { style: { fontWeight: 600 } }, labelTitle),`,
    ...buttonRow,
    '      )',
    '    }',
    '    return {',
    "      inject: ['slots'],",
    '      apply(ctx) {',
    `        ctx.slots.inject(${JSON.stringify(slot)}, () => ctx.slots.register({`,
    `          name: ${JSON.stringify(slot)},`,
    `          id: ${JSON.stringify(bundleId)},`,
    '          order: 5,',
    '          locale: NS,',
    '        }, PanelWidget))',
    '      },',
    '    }',
    '  },',
    '})',
    '',
  ].join('\n')
}

export function renderCompiledClient(srcClient) {
  return GENERATED_CLIENT_HEADER + srcClient
}

export function renderUnitTests(template, name, bundleId, slot) {
  if (template === 'host-tool') {
    return [
      "import assert from 'node:assert/strict'",
      "import { readFileSync } from 'node:fs'",
      "import test from 'node:test'",
      "import { TOOL_NAME, analyzeTextMetrics, apply } from '../index.js'",
      '',
      "test('registers expected Agent tool and produces contract output', async () => {",
      '  const registered = []',
      '  const ctx = {',
      '    tools: {',
      '      register(def) {',
      '        registered.push(def)',
      '        return () => {}',
      '      },',
      '    },',
      '  }',
      '  apply(ctx)',
      '  assert.equal(registered.length, 1)',
      '  assert.equal(registered[0].name, TOOL_NAME)',
      "  const out = await registered[0].execute({ text: 'hello dsh\\nworld' })",
      '  assert.deepEqual(out, { ok: true, plugin: ' +
        JSON.stringify(bundleId) +
        ', chars: 15, words: 3, lines: 2 })',
      '})',
      '',
      "test('manifest declares dsh.bundle.patch pointing to cordis.patch.yml', () => {",
      "  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))",
      `  assert.equal(pkg.name, ${JSON.stringify(name)})`,
      "  assert.equal(pkg.dsh?.bundle?.patch, './cordis.patch.yml')",
      `  assert.deepEqual(analyzeTextMetrics({ text: '' }), { ok: true, plugin: ${JSON.stringify(bundleId)}, chars: 0, words: 0, lines: 0 })`,
      '})',
      '',
    ].join('\n')
  }

  const clientTestLines = [
    "import assert from 'node:assert/strict'",
    "import { readFileSync } from 'node:fs'",
    "import test from 'node:test'",
    "import vm from 'node:vm'",
    ...(template === 'fullstack'
      ? ["import { ROUTE_PATH, TOOL_NAME, apply } from '../index.js'"]
      : []),
    '',
    'function loadClientBundle() {',
    "  const code = readFileSync(new URL('../client.js', import.meta.url), 'utf8')",
    '  let loaded = null',
    '  const sandbox = {',
    '    window: {',
    '      __ModuleLoader__: {',
    '        load(entry) {',
    '          loaded = entry',
    '        },',
    '      },',
    '    },',
    '  }',
    '  vm.runInNewContext(code, sandbox)',
    '  return loaded',
    '}',
    '',
    "test('client bundle registers target slot with plugin identity and theme tokens', () => {",
    '  const entry = loadClientBundle()',
    '  assert.ok(entry)',
    `  assert.equal(entry.id, ${JSON.stringify(name)})`,
    '  const fakeReact = {',
    '    createElement(type, props, ...children) {',
    '      return { type, props, children }',
    '    },',
    '    useState(init) {',
    '      return [init, () => {}]',
    '    },',
    '  }',
    "  const mod = entry.factory((id) => (id === 'react' ? fakeReact : null))",
    '  const regs = []',
    '  mod.apply({',
    '    slots: {',
    '      inject(_name, fn) {',
    '        fn()',
    '      },',
    '      register(meta, Comp) {',
    '        regs.push({ meta, Comp })',
    '      },',
    '    },',
    '  })',
    '  assert.equal(regs.length, 1)',
    `  assert.equal(regs[0].meta.name, ${JSON.stringify(slot)})`,
    `  assert.equal(regs[0].meta.id, ${JSON.stringify(bundleId)})`,
    '  const tree = regs[0].Comp({ t: (k) => k })',
    `  assert.equal(tree.props['data-dsh-plugin'], ${JSON.stringify(bundleId)})`,
    '})',
  ]

  if (template === 'fullstack') {
    clientTestLines.push(
      '',
      "test('fullstack host tool and HTTP route share identical service output', async () => {",
      '  const tools = []',
      '  const routes = []',
      '  apply({',
      '    tools: { register(def) { tools.push(def); return () => {} } },',
      '    connection: { fetch: { register(def) { routes.push(def); return () => {} } } },',
      '  })',
      '  assert.equal(tools[0].name, TOOL_NAME)',
      '  assert.equal(routes[0].path, ROUTE_PATH)',
      "  const toolOut = await tools[0].execute({ text: 'one two three' })",
      "  const req = new Request('http://127.0.0.1' + ROUTE_PATH, { method: 'POST', body: JSON.stringify({ text: 'one two three' }) })",
      '  const res = await routes[0].fetch(req)',
      '  assert.equal(res.status, 200)',
      '  const routeOut = await res.json()',
      '  assert.deepEqual(routeOut, toolOut)',
      '})',
    )
  }
  clientTestLines.push('')
  return clientTestLines.join('\n')
}

export function renderE2eConfig(configName = 'dsh-e2e.config.mjs', lane = 'browser') {
  return [
    `// DSH isolated E2E config (${configName}) — uses temporary DSH_HOME (software state isolation).`,
    'export default {',
    "  plugin: '.',",
    "  spec: 'e2e/smoke.spec.mjs',",
    "  out: '.tmp/e2e',",
    `  lane: ${JSON.stringify(lane)},`,
    "  channel: 'chromium',",
    '}',
    '',
  ].join('\n')
}

export function renderE2eSmokeSpec(template, bundleId) {
  const pluginAssertion =
    template === 'host-tool'
      ? [
          "  await h.typeDraft(page, 'e2e smoke: hello')",
          "  await page.keyboard.press('Enter')",
          "  await page.getByText('已按指令完成。').first().waitFor({ state: 'visible', timeout: 30000 })",
          "  expect(mock.requests.length >= 1, 'mock should receive at least one /v1/chat/completions request')",
        ]
      : [
          "  await h.typeDraft(page, 'e2e smoke: hello')",
          "  await page.keyboard.press('Enter')",
          "  await page.getByText('已按指令完成。').first().waitFor({ state: 'visible', timeout: 30000 })",
          "  expect(mock.requests.length >= 1, 'mock should receive at least one /v1/chat/completions request')",
          `  const widget = page.locator('[data-dsh-plugin="${bundleId}"]').first()`,
          "  await widget.waitFor({ state: 'visible', timeout: 15000 })",
        ]
  return [
    `// Plugin-specific E2E smoke test for ${bundleId} (${template}).`,
    'export default async function ({ page, h, expect, mock }) {',
    "  expect(mock && typeof mock.url === 'string', 'browser lane should inject dsh-llm-mock')",
    ...pluginAssertion,
    "  await h.shot('boot')",
    '}',
    '',
  ].join('\n')
}

export function renderReadmes(template, name, bundleId) {
  const hasClient = template !== 'host-tool'
  const buildStep = hasClient
    ? '\npnpm run build         # rebuild client.js after editing src/client.js'
    : ''
  const buildStepZh = hasClient
    ? '\npnpm run build         # 修改 src/client.js 后重建 client.js'
    : ''
  const en = [
    `# ${name}`,
    '',
    `DSH plugin (${template} template, bundle \`${bundleId}\`) scaffolded by \`dsh-plugin-scaffold-kit\`.`,
    '',
    '## Quick Start',
    '',
    '```bash',
    'pnpm install',
    'pnpm test' + buildStep,
    'npx dsh-plugin-toolchain verify --dir . --unit --load',
    'npx dsh-plugin-publish-check check --dir . --pack',
    '```',
    '',
    'To try it inside DSH Create Mode, ask DSH to install this local directory via `plugin_manager`.',
    '',
  ].join('\n')
  const zh = [
    `# ${name}`,
    '',
    `由 \`dsh-plugin-scaffold-kit\` 生成的 DSH 插件（模板：\`${template}\`，ID：\`${bundleId}\`）。`,
    '',
    '## 快速开始',
    '',
    '```bash',
    'pnpm install',
    'pnpm test' + buildStepZh,
    'npx dsh-plugin-toolchain verify --dir . --unit --load',
    'npx dsh-plugin-publish-check check --dir . --pack',
    '```',
    '',
    '如需在 DSH 创造模式中现场预览，请让 DSH 通过官方 `plugin_manager` 安装本目录。',
    '',
  ].join('\n')
  return { 'README.md': en, 'README.zh-CN.md': zh }
}

export function renderPreflightFile() {
  return renderPreflightScript()
}
