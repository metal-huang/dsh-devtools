// 纯模板渲染与规划：支持 host-tool（默认）、ui-panel、fullstack 三套 DSH 0.3 合规模板，
// 并保留 scaffoldFiles({ name, id, slot }) 既有导出兼容。

import {
  renderBuildScript,
  renderClientSource,
  renderCompiledClient,
  renderE2eConfig,
  renderE2eSmokeSpec,
  renderHostToolIndex,
  renderIconSvg,
  renderLocales,
  renderPreflightFile,
  renderReadmes,
  renderSharedService,
  renderUnitTests,
} from './template-files.mjs'

export const SCAFFOLD_TEMPLATES = Object.freeze(['host-tool', 'ui-panel', 'fullstack'])
export const DEFAULT_TEMPLATE = 'host-tool'
export const DEFAULT_SLOT = 'conversation.composer.dock'

export function normalizeBundleId(name, explicitId) {
  const raw =
    explicitId ||
    String(name || '@local/my-plugin')
      .split('/')
      .pop()
  const cleaned = String(raw || 'my-plugin')
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .replace(/^-+|-+$/g, '')
  return cleaned || 'my-plugin'
}

function buildPackageJson({ template, name, hasClient }) {
  const exportsMap = {
    '.': { import: './index.js', default: './index.js' },
    './cordis.patch.yml': './cordis.patch.yml',
    './locale/*.json': './locale/*.json',
    './icon': './icon.svg',
  }
  const files = [
    'README.md',
    'README.zh-CN.md',
    'index.js',
    'cordis.patch.yml',
    'icon.svg',
    'locale/',
  ]
  const scripts = {
    test: 'node --test "test/**/*.test.mjs"',
    preflight: 'node gate/preflight.mjs',
  }
  const dsh = {
    bundle: { patch: './cordis.patch.yml' },
  }
  if (template === 'host-tool' || template === 'fullstack') {
    files.push('src/service.mjs')
  }
  if (hasClient) {
    exportsMap['./client'] = './client.js'
    files.push('client.js')
    scripts.build = 'node build.mjs'
    dsh.client = {
      platform: 'web',
      immediately: true,
      inject: ['@deepseek-ai/dsh-client-ui-conversation', '@deepseek-ai/dsh-client-locale'],
    }
  }
  return {
    name,
    version: '0.1.0',
    private: true,
    type: 'module',
    description: `DSH plugin (${template}): ${name}`,
    icon: './icon.svg',
    exports: exportsMap,
    files,
    scripts,
    engines: {
      node: '>=22.15.0',
      dsh: '>=0.2.2-rc.5',
    },
    dsh,
  }
}

/**
 * 纯函数：生成完整模板文件映射（零磁盘写入）。
 * @param {object} opts
 * @returns {{ template: string, name: string, bundleId: string, slot: string, hasClient: boolean, files: Record<string, string>, nextSteps: string[] }}
 */
export function renderTemplate({
  template = DEFAULT_TEMPLATE,
  name = '@local/my-plugin',
  id,
  slot = DEFAULT_SLOT,
  e2eConfigName = 'dsh-e2e.config.mjs',
  includeE2e = false,
} = {}) {
  if (!SCAFFOLD_TEMPLATES.includes(template)) {
    throw new Error(
      `Unsupported template "${template}" (expected one of: ${SCAFFOLD_TEMPLATES.join(', ')})`,
    )
  }
  const bundleId = normalizeBundleId(name, id)
  const hasClient = template === 'ui-panel' || template === 'fullstack'
  const pkg = buildPackageJson({ template, name, hasClient })
  const routePath = template === 'fullstack' ? `/api/${bundleId}/analyze` : null

  const files = {
    'package.json': JSON.stringify(pkg, null, 2) + '\n',
    'cordis.patch.yml': `- insert:\n    - id: ${bundleId}\n      name: '${name}'\n`,
    'icon.svg': renderIconSvg(name),
    ...renderLocales(name, bundleId),
    ...renderReadmes(template, name, bundleId),
    '.gitignore': 'node_modules/\n.tmp/\n*.log\n',
    'gate/preflight.mjs': renderPreflightFile(),
    'test/plugin.test.mjs': renderUnitTests(template, name, bundleId, slot),
  }

  if (template === 'host-tool' || template === 'fullstack') {
    files['src/service.mjs'] = renderSharedService(bundleId)
    files['index.js'] = renderHostToolIndex(name, bundleId, {
      withConnectionRoute: template === 'fullstack',
    })
  } else {
    files['index.js'] =
      `/** Host half of ${name}; rendering is owned by ./client. */\nexport const name = ${JSON.stringify(name)}\nexport function apply() {}\n`
  }

  if (hasClient) {
    const srcClient = renderClientSource(name, bundleId, slot, { apiRoute: routePath })
    files['src/client.js'] = srcClient
    // Pre-render runnable client.js so official `plugin_manager.install_bundle` works immediately.
    files['client.js'] = renderCompiledClient(srcClient)
    files['build.mjs'] = renderBuildScript()
  }

  if (includeE2e) {
    files[e2eConfigName] = renderE2eConfig(e2eConfigName, 'browser')
    files['e2e/smoke.spec.mjs'] = renderE2eSmokeSpec(template, bundleId)
  }

  const nextSteps = [
    'pnpm install',
    'pnpm test',
    ...(hasClient ? ['pnpm run build'] : []),
    'npx dsh-plugin-toolchain verify --dir . --unit --load',
  ]
  return { template, name, bundleId, slot, hasClient, files, nextSteps }
}

/**
 * 兼容旧 API：默认生成 ui-panel 形态并附带 e2e.config.mjs，保证既有单测与自举烟测向后兼容。
 */
export function scaffoldFiles({
  name = '@local/my-plugin',
  id,
  slot = DEFAULT_SLOT,
  template = 'ui-panel',
  e2eConfigName = 'e2e.config.mjs',
} = {}) {
  return renderTemplate({
    template,
    name,
    id,
    slot,
    e2eConfigName,
    includeE2e: true,
  }).files
}
