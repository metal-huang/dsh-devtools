/**
 * Flat ESLint config for the dsh-plugin-toolchain monorepo gate.
 *
 * Correctness stays at `error`; complexity/size at `warn` (ratcheted by
 * gate/lint_baseline.json). Docs, generated reports and .tmp are ignored.
 */
import js from '@eslint/js'
import globals from 'globals'
import prettier from 'eslint-config-prettier'

export default [
  {
    ignores: [
      '**/node_modules/**',
      '.agents/worktrees/**',
      '.tmp/**',
      'gate/reports/**',
      'coverage/**',
      'docs/**',
      'packages/*/types/**',
      '**/*.d.ts',
    ],
  },
  {
    files: ['packages/**/*.mjs', 'gate/**/*.mjs', 'scripts/**/*.mjs'],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'module',
      globals: { ...globals.node },
    },
  },
  {
    // UI 动作库的 page.evaluate 回调在浏览器页内执行，需 browser globals。
    files: ['packages/dsh-plugin-ui-actions/src/**/*.mjs'],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'module',
      globals: { ...globals.node, ...globals.browser },
    },
  },
  {
    // dsh-plugin-toolchain 的 DSH 0.3 Plugins 页轻量前端脚本在浏览器运行，采用经典脚本加载。
    files: ['packages/dsh-plugin-toolchain/client.js'],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'script',
      globals: { ...globals.browser },
    },
  },
  js.configs.recommended,
  {
    rules: {
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' }],
      'no-useless-escape': 'off',
      'no-control-regex': 'off',
      'no-case-declarations': 'off',
      // 删除只准走受审的安全实现：禁止在别处手写 rm / rmSync / rmdir / unlink。
      // 允许清单见下方 cost：只有「安全删除实现本体 / 独立包探针 / 测试夹具」可以关掉本规则。
      'no-restricted-syntax': [
        'error',
        {
          selector: 'CallExpression[callee.name=/^(rm|rmSync|rmdir|rmdirSync|unlink|unlinkSync)$/]',
          message:
            '禁止手写删除（rm/rmSync/rmdir/unlink 等）。请改用 dsh-isolated-env 的 safeRemoveHome / removeTempLink；确需例外必须进 eslint.config.mjs 的 rm 允许清单并写明原因。',
        },
        {
          selector:
            'CallExpression[callee.property.name=/^(rm|rmSync|rmdir|rmdirSync|unlink|unlinkSync)$/]',
          message:
            '禁止手写删除（fs.rm / fs.rmSync 等）。请改用 dsh-isolated-env 的 safeRemoveHome / removeTempLink。',
        },
      ],
    },
  },
  {
    // rm 允许清单（仅这四类，新增必须在这里写明原因）：
    // ① 安全删除实现本体；② dsh-plugin-compat 独立包的探针临时 home（该文件内已加本地路径守卫）；
    // ③ dsh-plugin-publish-check 独立包的离线 tarball 验货临时目录（该文件内已加本地路径守卫）；
    // ④ 测试文件清各自的临时夹具。
    files: [
      'packages/dsh-isolated-env/src/index.mjs',
      'packages/dsh-plugin-compat/src/capabilities.mjs',
      'packages/dsh-plugin-publish-check/src/security.mjs',
      'packages/*/test/**/*.mjs',
    ],
    rules: { 'no-restricted-syntax': 'off' },
  },
  {
    files: ['packages/**/*.mjs', 'gate/**/*.mjs', 'scripts/**/*.mjs', 'packages/*/test/**/*.mjs'],
    rules: {
      complexity: ['warn', 15],
      'max-depth': ['warn', 5],
      'max-lines-per-function': ['warn', { max: 200, skipBlankLines: true, skipComments: true }],
      'max-params': ['warn', 5],
    },
  },
  prettier,
]
