// 全量 14 包工具链矩阵元数据：供 CLI `list`、文档核对与编程式查询共享。

export const TOOLCHAIN_PACKAGES = Object.freeze([
  {
    name: 'dsh-plugin-toolchain',
    tier: 'entry',
    bundled: true,
    invoke: 'dsh plugin add dsh-plugin-toolchain',
    summary:
      'Unified DSH plugin entry: native SkillProvider, 4 read-only Agent tools, and lightweight CLI.',
    summaryZh: '统一 DSH 插件入口：内置 SkillProvider、4 个只读 Agent 工具与轻量统一 CLI。',
  },
  {
    name: 'dsh-plugin-compat',
    tier: 'core',
    bundled: true,
    invoke: 'npx dsh-plugin-compat check',
    summary:
      'DSH version detection, capability fingerprinting, and reusable profile/plugin file checks.',
    summaryZh: 'DSH 版本探测、能力指纹与可复用的 profile/插件文件检查。',
  },
  {
    name: 'dsh-plugin-diagnose',
    tier: 'core',
    bundled: true,
    invoke: 'npx dsh-plugin-diagnose --profile-dir <dir> --plugin <pkg>',
    summary:
      'Diagnose installed-but-inactive plugins: deps, symlinks, dsh.bundle, patch, client.js, and --dump-config warnings.',
    summaryZh: '诊断“插件已安装但未生效”：依赖、链接、dsh.bundle、patch、client.js 与 dump 告警。',
  },
  {
    name: 'dsh-plugin-publish-check',
    tier: 'tooling',
    bundled: true,
    invoke: 'npx dsh-plugin-publish-check check --dir . --pack',
    summary:
      'Publish-readiness check: metadata, bin shebangs, exports/files targets, dsh.bundle, and npm pack dry-run.',
    summaryZh: '发布前契约体检：元数据、bin shebang、exports/files 目标、dsh.bundle 与试打包。',
  },
  {
    name: 'dsh-plugin-gate-kit',
    tier: 'tooling',
    bundled: true,
    invoke: 'npx dsh-plugin-gate-kit preflight',
    summary: 'Cross-OS native node_modules preflight check and gate/preflight.mjs generator.',
    summaryZh: '跨 OS 原生 node_modules 预检与 gate/preflight.mjs 模板生成。',
  },
  {
    name: 'dsh-plugin-repro',
    tier: 'tooling',
    bundled: true,
    invoke: 'npx dsh-plugin-repro collect --plugin . --profile-dir <dir>',
    summary:
      'Collect redacted bug-report bundles (versions, env, manifest, diagnostics, e2e logs).',
    summaryZh: '收集脱敏 bug 复现包（版本、环境、manifest、诊断与可选 e2e 日志）。',
  },
  {
    name: 'dsh-plugin-e2e',
    tier: 'core',
    bundled: false,
    invoke: 'npx dsh-plugin-e2e run',
    summary:
      'Isolated DSH E2E runner (browser / http / stdio / desktop) with scripted mock LLM and Playwright.',
    summaryZh:
      '隔离 DSH 端到端测试运行器（browser/http/stdio/desktop），含 mock 模型与 Playwright。',
  },
  {
    name: 'dsh-isolated-env',
    tier: 'core',
    bundled: false,
    invoke: 'npm i -D dsh-isolated-env',
    summary:
      'Programmatic throwaway DSH_HOME instance manager with plugin wiring, concurrency gate, and safe cleanup.',
    summaryZh: '编程式临时隔离 DSH_HOME 实例管理、插件接线、并发闸门与安全清理。',
  },
  {
    name: 'dsh-llm-mock',
    tier: 'core',
    bundled: false,
    invoke: 'npm i -D dsh-llm-mock',
    summary:
      'Self-contained OpenAI-compatible scriptable mock LLM server (success / stall / tool_call).',
    summaryZh: '自包含、OpenAI 兼容的可脚本化 mock LLM 服务（success/stall/tool_call）。',
  },
  {
    name: 'dsh-plugin-ui-actions',
    tier: 'core',
    bundled: false,
    invoke: 'npm i -D dsh-plugin-ui-actions',
    summary:
      'Playwright UI helper kit for DSH web: onboarding dismiss, drafts, geometry, golden pixels, aria snapshots.',
    summaryZh: 'DSH Web UI 的 Playwright 动作库：去引导、草稿、几何、金标准像素与 aria 快照。',
  },
  {
    name: 'dsh-session-assert',
    tier: 'core',
    bundled: false,
    invoke: 'npm i -D dsh-session-assert',
    summary:
      'Decode multi-frame zstd DSH session logs and assert turn/end, assistant, and content.',
    summaryZh: '解码多帧 zstd 会话日志并断言 turn/end、assistant 与正文内容。',
  },
  {
    name: 'dsh-plugin-scaffold-kit',
    tier: 'tooling',
    bundled: false,
    invoke: 'npx dsh-plugin-scaffold-kit init --dir ./my-plugin --name dsh-my-plugin',
    summary:
      'Scaffold a new DSH UI plugin repo with bundle manifest, patch, host/client, build, e2e, and preflight.',
    summaryZh: '生成新 DSH UI 插件仓库骨架（bundle、patch、host/client、build、e2e、preflight）。',
  },
  {
    name: 'dsh-plugin-testkit',
    tier: 'tooling',
    bundled: false,
    invoke: 'npm i -D dsh-plugin-testkit',
    summary: 'Browserless client-half unit-test sandbox (fake __ModuleLoader__ + React stub).',
    summaryZh: '无浏览器客户端半侧单测沙箱（模拟 __ModuleLoader__ 与 React 桩）。',
  },
  {
    name: 'dsh-plugin-bench',
    tier: 'tooling',
    bundled: false,
    invoke: 'npx dsh-plugin-bench run --config e2e.config.mjs --runs 5',
    summary: 'Benchmark per-turn latency (min/mean/p50/p95/max) and pass rate against a baseline.',
    summaryZh: '测量插件每轮延迟（min/mean/p50/p95/max）与通过率，支持基线对比。',
  },
])

export function formatPackageMatrix(packages = TOOLCHAIN_PACKAGES) {
  const lines = [`dsh-plugin-toolchain ecosystem (${packages.length} packages):`, '']
  const groups = [
    ['Entry (Unified DSH Plugin)', (p) => p.tier === 'entry'],
    [
      'Bundled Lightweight Core & Tooling (zero heavy deps)',
      (p) => p.tier !== 'entry' && p.bundled,
    ],
    ['On-Demand Heavy / Browser / Dev Packages (via npx / devDependencies)', (p) => !p.bundled],
  ]
  for (const [heading, pred] of groups) {
    lines.push(`[${heading}]`)
    for (const pkg of packages.filter(pred)) {
      lines.push(`  - ${pkg.name.padEnd(26)} ${pkg.summary}`)
      lines.push(`    ${' '.repeat(26)} -> ${pkg.invoke}`)
    }
    lines.push('')
  }
  return lines.join('\n').trimEnd()
}
