// 全量 14 包工具链四层架构与三档分发矩阵元数据：供 CLI `matrix`/`tiers`/`init`、文档核对与编程式查询共享。

export const TOOLCHAIN_LAYERS = Object.freeze([
  {
    id: 'L0',
    name: 'Unified Host Entry',
    nameZh: 'L0 统一入口',
    summary:
      'Pure-JS zero-heavy-dep DSH plugin carrying native SkillProvider, read-only Agent tools, Plugins-page workbench UI, and unified CLI.',
    summaryZh:
      '装在 DSH 宿主内的极轻纯 JS 入口：原生 SkillProvider、只读 Agent 工具、官方插件页工作台 UI 与统一 CLI。',
  },
  {
    id: 'L1',
    name: 'Static & Security Checks',
    nameZh: 'L1 静态与安全体检',
    summary:
      'Zero-execution offline package audit, publish checks, DSH compat checks, profile diagnostics, cross-OS preflight, and redacted repro bundles.',
    summaryZh:
      '零代码执行离线安全验货、发版契约校验、DSH 兼容探测、profile 诊断、跨 OS 预检与脱敏复现包。',
  },
  {
    id: 'L2',
    name: 'State Isolation & Mock',
    nameZh: 'L2 状态隔离与 Mock',
    summary:
      'Software state isolation (temp DSH_HOME/ports/profiles, NOT an OS security sandbox), scriptable mock LLM, browserless client testkit, zstd log assertions, and plugin scaffolding.',
    summaryZh:
      '软件状态隔离（临时 DSH_HOME/端口/profile，非 OS 安全沙盒）、可脚本化 mock LLM、无浏览器单测沙箱、zstd 会话断言与脚手架。',
  },
  {
    id: 'L3',
    name: 'Browser E2E & Benchmarking',
    nameZh: 'L3 浏览器 E2E 与基准',
    summary:
      'Playwright browser/HTTP/stdio/desktop E2E runner, DSH web UI actions, and paired interleaved A/B latency benchmarks.',
    summaryZh:
      'Playwright 浏览器/HTTP/stdio/desktop E2E 运行器、DSH UI 动作库与交替配对 A/B 基准。',
  },
])

export const TOOLCHAIN_PACKAGES = Object.freeze([
  {
    name: 'dsh-plugin-toolchain',
    layer: 'L0',
    tier: 'entry',
    bundled: true,
    invoke: 'dsh plugin add dsh-plugin-toolchain',
    summary:
      'Unified DSH plugin entry: native SkillProvider, 5 read-only Agent tools, tier bootstrapper, and lightweight CLI.',
    summaryZh:
      '统一 DSH 插件入口：内置 SkillProvider、5 个只读 Agent 工具、分档引导与轻量统一 CLI。',
  },
  {
    name: 'dsh-plugin-compat',
    layer: 'L1',
    tier: 'core',
    bundled: true,
    invoke: 'npx dsh-plugin-compat check',
    summary:
      'DSH version detection, capability fingerprinting, and reusable profile/plugin file checks.',
    summaryZh: 'DSH 版本探测、能力指纹与可复用的 profile/插件文件检查。',
  },
  {
    name: 'dsh-plugin-diagnose',
    layer: 'L1',
    tier: 'core',
    bundled: true,
    invoke: 'npx dsh-plugin-diagnose --profile-dir <dir> --plugin <pkg>',
    summary:
      'Diagnose installed-but-inactive plugins: deps, symlinks, dsh.bundle, patch, client.js, and --dump-config warnings.',
    summaryZh: '诊断“插件已安装但未生效”：依赖、链接、dsh.bundle、patch、client.js 与 dump 告警。',
  },
  {
    name: 'dsh-plugin-publish-check',
    layer: 'L1',
    tier: 'tooling',
    bundled: true,
    invoke: 'npx dsh-plugin-publish-check check --dir . --pack',
    summary:
      'Publish-readiness check & offline security audit: metadata, bin shebangs, binary magic bytes, install scripts, and transitive hook scans.',
    summaryZh:
      '发版体检与离线安全扫描：元数据、bin shebang、二进制魔数、安装钩子与传递依赖递归扫描。',
  },
  {
    name: 'dsh-plugin-gate-kit',
    layer: 'L1',
    tier: 'tooling',
    bundled: true,
    invoke: 'npx dsh-plugin-gate-kit preflight',
    summary: 'Cross-OS native node_modules preflight check and gate/preflight.mjs generator.',
    summaryZh: '跨 OS 原生 node_modules 预检与 gate/preflight.mjs 模板生成。',
  },
  {
    name: 'dsh-plugin-repro',
    layer: 'L1',
    tier: 'tooling',
    bundled: true,
    invoke: 'npx dsh-plugin-repro collect --plugin . --profile-dir <dir>',
    summary:
      'Collect redacted bug-report bundles (versions, env, manifest, diagnostics, e2e logs).',
    summaryZh: '收集脱敏 bug 复现包（版本、环境、manifest、诊断与可选 e2e 日志）。',
  },
  {
    name: 'dsh-isolated-env',
    layer: 'L2',
    tier: 'core',
    bundled: false,
    invoke: 'pnpm add -D dsh-isolated-env',
    summary:
      'Programmatic software state isolation: throwaway DSH_HOME, plugin wiring, concurrency gate, and safe cleanup (not an OS sandbox).',
    summaryZh: '编程式软件状态隔离：临时 DSH_HOME、插件接线、并发闸门与安全清理（非 OS 沙盒）。',
  },
  {
    name: 'dsh-llm-mock',
    layer: 'L2',
    tier: 'core',
    bundled: false,
    invoke: 'pnpm add -D dsh-llm-mock',
    summary:
      'Self-contained OpenAI-compatible scriptable mock LLM server (success / stall / tool_call).',
    summaryZh: '自包含、OpenAI 兼容的可脚本化 mock LLM 服务（success/stall/tool_call）。',
  },
  {
    name: 'dsh-plugin-testkit',
    layer: 'L2',
    tier: 'tooling',
    bundled: false,
    invoke: 'pnpm add -D dsh-plugin-testkit',
    summary: 'Browserless client-half unit-test sandbox (fake __ModuleLoader__ + React stub).',
    summaryZh: '无浏览器客户端半侧单测沙箱（模拟 __ModuleLoader__ 与 React 桩）。',
  },
  {
    name: 'dsh-session-assert',
    layer: 'L2',
    tier: 'core',
    bundled: false,
    invoke: 'pnpm add -D dsh-session-assert',
    summary:
      'Decode multi-frame zstd DSH session logs and assert turn/end, assistant, and content.',
    summaryZh: '解码多帧 zstd 会话日志并断言 turn/end、assistant 与正文内容。',
  },
  {
    name: 'dsh-plugin-scaffold-kit',
    layer: 'L1',
    tier: 'tooling',
    bundled: true,
    invoke: 'npx dsh-plugin-toolchain create <name> --template host-tool|ui-panel|fullstack',
    summary:
      'Pure DSH 0.3 multi-template renderer (host-tool / ui-panel / fullstack) powering `dsh-plugin-toolchain create`.',
    summaryZh:
      'DSH 0.3 三模板纯渲染引擎（host-tool / ui-panel / fullstack），驱动 `dsh-plugin-toolchain create`。',
  },
  {
    name: 'dsh-plugin-e2e',
    layer: 'L3',
    tier: 'core',
    bundled: false,
    invoke: 'npx dsh-plugin-e2e run',
    summary:
      'Isolated DSH E2E runner (browser / http / stdio / desktop) with scripted mock LLM and Playwright.',
    summaryZh:
      '隔离 DSH 端到端测试运行器（browser/http/stdio/desktop），含 mock 模型与 Playwright。',
  },
  {
    name: 'dsh-plugin-ui-actions',
    layer: 'L3',
    tier: 'core',
    bundled: false,
    invoke: 'pnpm add -D dsh-plugin-ui-actions',
    summary:
      'Playwright UI helper kit for DSH web: onboarding dismiss, drafts, geometry, golden pixels, aria snapshots.',
    summaryZh: 'DSH Web UI 的 Playwright 动作库：去引导、草稿、几何、金标准像素与 aria 快照。',
  },
  {
    name: 'dsh-plugin-bench',
    layer: 'L3',
    tier: 'tooling',
    bundled: false,
    invoke: 'npx dsh-plugin-bench run --config dsh-e2e.config.mjs --runs 5 --interleaved',
    summary:
      'Benchmark per-turn latency (min/mean/p50/p95/max) with optional paired interleaved A/B baseline comparison.',
    summaryZh: '测量插件每轮延迟（min/mean/p50/p95/max），支持交替配对 A/B 基线对比。',
  },
])

const MINIMAL_TIER_PACKAGES = Object.freeze([
  'dsh-plugin-testkit',
  'dsh-isolated-env',
  'dsh-llm-mock',
  'dsh-session-assert',
  'dsh-plugin-publish-check',
  'dsh-plugin-gate-kit',
])

const E2E_EXTRA_PACKAGES = Object.freeze([
  'dsh-plugin-e2e',
  'dsh-plugin-ui-actions',
  'dsh-plugin-bench',
  'playwright-core',
])

export const TOOLCHAIN_TIERS = Object.freeze({
  host: Object.freeze({
    id: 'host',
    layerScope: ['L0', 'L1'],
    installTarget: 'dsh-profile',
    installCommand: 'dsh plugin add dsh-plugin-toolchain',
    packages: Object.freeze(['dsh-plugin-toolchain']),
    externalPackages: Object.freeze([]),
    summary:
      'Ultra-light pure-JS DSH host plugin: native SkillProvider, 5 read-only Agent tools, and unified CLI (zero browser/native deps).',
    summaryZh:
      '装在 DSH 宿主里的极轻纯 JS 入口：原生 SkillProvider、5 个只读诊断/验货工具与统一 CLI（零浏览器与原生依赖）。',
  }),
  minimal: Object.freeze({
    id: 'minimal',
    layerScope: ['L1', 'L2'],
    installTarget: 'plugin-repo',
    installCommand: 'npx dsh-plugin-toolchain init --dir . --profile minimal',
    packages: MINIMAL_TIER_PACKAGES,
    externalPackages: Object.freeze([]),
    summary:
      'Pure-Node plugin dev/test tier (zero browser dependencies): testkit, state-isolated env, mock LLM, zstd session assert, publish-check, and gate-kit.',
    summaryZh:
      '目标插件仓轻量纯 Node 开发测试档（零浏览器依赖）：testkit、状态隔离、mock LLM、会话日志断言、发布安全体检与跨 OS 预检。',
  }),
  e2e: Object.freeze({
    id: 'e2e',
    layerScope: ['L1', 'L2', 'L3'],
    installTarget: 'plugin-repo',
    extends: 'minimal',
    installCommand: 'npx dsh-plugin-toolchain init --dir . --profile e2e',
    packages: Object.freeze([...MINIMAL_TIER_PACKAGES, ...E2E_EXTRA_PACKAGES]),
    extraPackages: E2E_EXTRA_PACKAGES,
    externalPackages: Object.freeze(['playwright-core']),
    summary:
      'Full browser E2E & paired interleaved A/B benchmark tier layered on top of minimal (+ e2e, ui-actions, bench, playwright-core).',
    summaryZh:
      '目标插件仓全量浏览器 E2E 与交替配对基准档，叠加在 minimal 之上（+ e2e、ui-actions、bench、playwright-core）。',
  }),
})

export function formatPackageMatrix(packages = TOOLCHAIN_PACKAGES) {
  const lines = [`dsh-plugin-toolchain 4-layer architecture (${packages.length} packages):`, '']
  for (const layer of TOOLCHAIN_LAYERS) {
    lines.push(`[${layer.id}: ${layer.name}] ${layer.summary}`)
    for (const pkg of packages.filter((p) => p.layer === layer.id)) {
      const tag = pkg.bundled ? '[bundled]' : '[on-demand]'
      lines.push(`  - ${pkg.name.padEnd(26)} ${tag.padEnd(12)} ${pkg.summary}`)
      lines.push(`    ${' '.repeat(39)} -> ${pkg.invoke}`)
    }
    lines.push('')
  }
  return lines.join('\n').trimEnd()
}

export function formatTiersSummary(tiers = TOOLCHAIN_TIERS) {
  const lines = ['dsh-plugin-toolchain installation tiers:', '']
  for (const tier of Object.values(tiers)) {
    const ext = tier.extends ? ` (extends ${tier.extends})` : ''
    lines.push(
      `[${tier.id}]${ext}  target=${tier.installTarget}  layers=${tier.layerScope.join('+')}`,
    )
    lines.push(`  ${tier.summary}`)
    lines.push(`  packages: ${tier.packages.join(', ')}`)
    lines.push(`  setup:    ${tier.installCommand}`)
    lines.push('')
  }
  return lines.join('\n').trimEnd()
}
