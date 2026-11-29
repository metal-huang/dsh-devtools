import { renderPreflightScript } from 'dsh-plugin-gate-kit'
// 生成新 DSH UI 插件仓库的文件集合（基于官方 decoration 模板的结构）。
export function scaffoldFiles({ name, id, slot }) {
  const pkg = {
    name,
    version: '0.1.0',
    private: true,
    license: 'MIT',
    type: 'module',
    description: `DSH plugin: ${name}`,
    exports: { '.': './index.js', './client': './client.js' },
    files: ['index.js', 'client.js', 'cordis.patch.yml'],
    scripts: { build: 'node build.mjs' },
    dsh: {
      bundle: { patch: './cordis.patch.yml' },
      client: {
        platform: 'web',
        immediately: true,
        inject: ['@deepseek-ai/dsh-client-ui-conversation'],
      },
    },
  }
  return {
    'package.json': JSON.stringify(pkg, null, 2) + '\n',
    'index.js': `/** Host half of the bundle; the Client module owns rendering. */\nexport function apply() {}\n`,
    'cordis.patch.yml': `- insert:\n    - id: ${id}\n      name: '${name}'\n`,
    'src/client.js': `window.__ModuleLoader__.load({
  id: '${id}',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    function Decoration() {
      return h('svg', { viewBox: '0 0 64 64', width: 48, height: 48, 'aria-hidden': true, style: { display: 'block', pointerEvents: 'none' } }, h('circle', { cx: 32, cy: 32, r: 24, fill: '#247bbf' }))
    }
    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('${slot}', () => ctx.slots.register({ name: '${slot}', id: '${id}', order: 5 }, Decoration))
      },
    }
  },
})
`,
    'build.mjs': `// 无打包：把可读源 src/client.js 复制到包根 client.js，并加 GENERATED 头。
import { readFileSync, writeFileSync } from 'node:fs'
const src = readFileSync(new URL('./src/client.js', import.meta.url), 'utf8')
const header = '// GENERATED from src/client.js by build.mjs — do not edit.\\n'
writeFileSync(new URL('./client.js', import.meta.url), header + src)
console.log('built client.js')
`,
    '.gitignore': 'node_modules/\n.tmp/\nclient.js\n*.log\n',
    'README.md': `# ${name}

DSH UI 插件（由 dsh-plugin-scaffold-kit 生成）。

## 开发
\`\`\`bash
npm install
npm run build                 # 生成 client.js（不要手改）
# 装进某个 profile（示例，按需）：
# dsh plugin --profile web add <本目录>
\`\`\`
- 客户端 UI 在 \`src/client.js\`（改它，然后 \`npm run build\`）；Host 半侧在 \`index.js\`；bundle 声明在 \`cordis.patch.yml\` + \`package.json\` 的 \`dsh\` 字段。

## E2E（可选）
\`\`\`bash
npm i -D dsh-plugin-e2e
npx dsh-plugin-e2e install-browser
npx dsh-plugin-e2e run            # 读 e2e.config.mjs
\`\`\`

## 门禁（可选）
\`\`\`bash
npm i -D dsh-plugin-gate-kit
npx dsh-plugin-gate-kit preflight
npx dsh-plugin-gate-kit init          # 生成 gate/preflight.mjs
\`\`\`
`,
    'e2e.config.mjs': `export default {\n  plugin: '.',\n  spec: 'e2e/smoke.spec.mjs',\n  out: '.tmp/e2e',\n  channel: 'chromium',\n}\n`,
    'e2e/smoke.spec.mjs': `// 最小但真实的 browser mock 闭环：输入草稿 → Enter 发送 → 断言 mock 回复渲染 + mock 收到请求。
// CLI 注入 { page, h, expect, mock }；默认 browser lane 会真起自带 dsh-llm-mock（successText 默认“已按指令完成。”）。
export default async function ({ page, h, expect, mock }) {
  expect(mock && typeof mock.url === 'string', 'browser lane 应注入真实可用的 mock')
  await h.typeDraft(page, 'e2e smoke：你好')
  await page.keyboard.press('Enter')
  // 通用文本等待：用 mock 的默认 successText，不依赖插件私有选择器。
  await page.getByText('已按指令完成。').first().waitFor({ state: 'visible', timeout: 30000 })
  expect(mock.requests.length >= 1, 'mock 应至少收到一次 /v1/chat/completions 请求')
  await h.shot('boot')
}
`,
    'gate/preflight.mjs': renderPreflightScript(),
  }
}
