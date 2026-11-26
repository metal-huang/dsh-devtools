/**
 * Flat ESLint config for the dsh-devtools monorepo gate.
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
  js.configs.recommended,
  {
    rules: {
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' }],
      'no-useless-escape': 'off',
      'no-control-regex': 'off',
      'no-case-declarations': 'off',
    },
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
