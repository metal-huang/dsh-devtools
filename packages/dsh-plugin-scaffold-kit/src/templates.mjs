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
      client: { platform: 'web', immediately: true, inject: ['@deepseek-ai/dsh-client-ui-conversation'] },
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
    'e2e.config.mjs': `export default {\n  plugin: '.',\n  spec: 'e2e/smoke.spec.mjs',\n  out: '.tmp/e2e',\n  channel: 'msedge',\n}\n`,
    'e2e/smoke.spec.mjs': `// 最小冒烟：先能起实例、能截图即可；按你的插件补真实断言。
export default async function ({ h, expect }) {
  await h.shot('boot')
  expect(true, 'boot ok')
}
`,
    'gate/preflight.mjs': `// 平台原生包 preflight：检测 node_modules 是否被另一个 OS 装过（jscpd 等原生包）。
import { readdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
const OS = { win32: 'windows', darwin: 'darwin', linux: 'linux' }[process.platform] || process.platform
const RE = /^(?:@[^/]+\\/)?[^/]+-(windows|linux|darwin)-(x64|arm64|ia32)(?:-|$)/
export function checkNative(dir = process.cwd()) {
  const nm = join(dir, 'node_modules')
  if (!existsSync(nm)) return []
  const names = []
  for (const n of readdirSync(nm)) {
    if (n.startsWith('@')) { try { for (const s of readdirSync(join(nm, n))) names.push(n + '/' + s) } catch {} }
    else names.push(n)
  }
  const p = []
  for (const n of names) {
    const b = n.includes('/') ? n.split('/').pop() : n
    const m = RE.exec(b)
    if (m && m[1] !== OS) p.push(n)
  }
  return p
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const p = checkNative()
  if (p.length) { console.error('[preflight] ' + p.join('; ')); process.exit(1) }
  console.log('[preflight] ok（' + process.platform + '）')
}
`,
  }
}
