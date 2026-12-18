// dsh-plugin-toolchain 统一 DSH 插件入口与编程式导出。
// 顶层零强制依赖（inject = []），在 apply() 内通过独立子注入按需挂载 skills 与 tools，
// 确保在仅有 skills、仅有 tools、两者均在或两者均缺的 DSH 0.2/0.3 组合中都能干净加载与完整卸载。
import {
  BUNDLED_SKILL_RANK,
  DEFAULT_SKILL_ENTRY,
  SKILL_PROVIDER_NAME,
  ToolchainSkillProvider,
  installBundledSkill,
  isSkillName,
  parseSkillFrontmatter,
  readBundledSkill,
} from './skill-provider.mjs'
import {
  DEFAULT_PROC_TIMEOUT_MS,
  createAbortError,
  createTimeoutError,
  killProcessTree,
  resolveExistingDshCli,
  runAsyncCommand,
  runAsyncDsh,
} from './async-proc.mjs'
import {
  AUDIT_OUTPUT_SCHEMA,
  DEFAULT_AUDIT_TIMEOUT_MS,
  MAX_AUDIT_TIMEOUT_MS,
  MIN_AUDIT_TIMEOUT_MS,
  SECURITY_SUMMARY_SCHEMA,
  summarizeSecurityReport,
  validateAuditRegistryUrl,
} from './audit-tool.mjs'
import {
  TOOL_OUTPUT_SCHEMAS,
  createToolchainTools,
  isFullAbsolutePath,
  registerToolchainTools,
  resolveSessionCwd,
  resolveTargetDir,
  runAuditPackage,
  runCompat,
  runDiagnose,
  runPreflight,
  runPublishCheck,
  validateToolArgs,
} from './tools.mjs'
import {
  TOOLCHAIN_LAYERS,
  TOOLCHAIN_PACKAGES,
  TOOLCHAIN_TIERS,
  formatPackageMatrix,
  formatTiersSummary,
} from './catalog.mjs'
import {
  BOOTSTRAP_PROFILES,
  FALLBACK_PACKAGE_VERSIONS,
  applyTierBootstrap,
  planTierBootstrap,
  renderMinimalE2eConfig,
  renderMinimalE2eSpec,
  resolveToolchainPackageVersions,
} from './bootstrap.mjs'
import { collectRepro, redact } from 'dsh-plugin-repro'

export const name = 'dsh-plugin-toolchain'
export const inject = []

function attachOptionalService(ctx, serviceName, mount) {
  if (!ctx || typeof ctx !== 'object') return
  if (typeof ctx.inject === 'function') {
    ctx.inject([serviceName], (scope) => mount(scope))
    return
  }
  if (ctx[serviceName]) mount(ctx)
}

/**
 * Mount the bundled SkillProvider and 5 read-only Agent tools when their services exist.
 * Returns void at the top level while child ctx.inject callbacks return idempotent disposers.
 */
export function apply(ctx, config = {}) {
  const cfg = config && typeof config === 'object' ? config : {}
  const skillEntry =
    typeof cfg.skillEntry === 'string' && cfg.skillEntry.trim() ? cfg.skillEntry : undefined

  if (cfg.skills !== false) {
    attachOptionalService(ctx, 'skills', (scope) => {
      if (scope?.skills && typeof scope.skills.registerProvider === 'function') {
        const dispose = scope.skills.registerProvider(() => new ToolchainSkillProvider(skillEntry))
        return typeof dispose === 'function' ? dispose : undefined
      }
      return undefined
    })
  }

  if (cfg.tools !== false) {
    attachOptionalService(ctx, 'tools', (scope) => registerToolchainTools(scope))
  }
}

export {
  BUNDLED_SKILL_RANK,
  DEFAULT_SKILL_ENTRY,
  SKILL_PROVIDER_NAME,
  ToolchainSkillProvider,
  installBundledSkill,
  isSkillName,
  parseSkillFrontmatter,
  readBundledSkill,
  DEFAULT_PROC_TIMEOUT_MS,
  createAbortError,
  createTimeoutError,
  killProcessTree,
  resolveExistingDshCli,
  runAsyncCommand,
  runAsyncDsh,
  AUDIT_OUTPUT_SCHEMA,
  DEFAULT_AUDIT_TIMEOUT_MS,
  MIN_AUDIT_TIMEOUT_MS,
  MAX_AUDIT_TIMEOUT_MS,
  SECURITY_SUMMARY_SCHEMA,
  summarizeSecurityReport,
  validateAuditRegistryUrl,
  TOOL_OUTPUT_SCHEMAS,
  createToolchainTools,
  isFullAbsolutePath,
  registerToolchainTools,
  resolveSessionCwd,
  resolveTargetDir,
  runAuditPackage,
  runCompat,
  runDiagnose,
  runPreflight,
  runPublishCheck,
  validateToolArgs,
  TOOLCHAIN_LAYERS,
  TOOLCHAIN_PACKAGES,
  TOOLCHAIN_TIERS,
  formatPackageMatrix,
  formatTiersSummary,
  BOOTSTRAP_PROFILES,
  FALLBACK_PACKAGE_VERSIONS,
  planTierBootstrap,
  applyTierBootstrap,
  renderMinimalE2eConfig,
  renderMinimalE2eSpec,
  resolveToolchainPackageVersions,
  collectRepro,
  redact,
}
