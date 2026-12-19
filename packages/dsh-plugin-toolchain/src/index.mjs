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
  getTierPackageSpec,
  mergeKeyMap,
  planTierBootstrap,
  renderMinimalE2eConfig,
  renderMinimalE2eSpec,
  resolveEffectiveE2eConfigName,
  resolveToolchainPackageVersions,
} from './bootstrap.mjs'
import { applyCreate, planCreate } from './project/create.mjs'
import {
  CREATED_PLUGINS_DIR,
  applyGraduate,
  listCreatedPrototypes,
  planGraduate,
} from './project/graduate.mjs'
import { applyProjectPlan, toPublicProjectPlan, validatePackageName } from './project/plan.mjs'
import {
  ISOLATION_BOUNDARY_NOTE,
  VERIFY_STAGES,
  VERIFY_STATUSES,
  evaluatePluginDeclaredCompat,
  planVerification,
  resolveE2eCliBin,
} from './verify/plan.mjs'
import { runVerify } from './verify/coordinator.mjs'
import { createToolchainService } from './services/toolchain-service.mjs'
import { CONNECTION_ROUTES, registerConnectionRoutes } from './adapters/connection.mjs'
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

function readAuthorizedWorkspacePaths(scope) {
  const dirs = []
  try {
    const reg = typeof scope?.get === 'function' ? scope.get('workspaceRegistry') : null
    if (reg && typeof reg.list === 'function') {
      for (const ws of reg.list() || []) {
        if (typeof ws?.path === 'string' && ws.path.trim()) dirs.push(ws.path.trim())
      }
    }
  } catch {}
  return dirs
}

/**
 * Mount the bundled SkillProvider, 7 read-only Agent tools, and Plugins-page Connection routes.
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

  if (cfg.ui !== false && cfg.connection !== false) {
    attachOptionalService(ctx, 'connection', (scope) => {
      const allowedWorkspaces = Array.isArray(cfg.allowedWorkspaces) ? cfg.allowedWorkspaces : []
      const profileDir =
        typeof cfg.profileDir === 'string' && cfg.profileDir.trim()
          ? cfg.profileDir.trim()
          : process.env.DSH_PROFILE_DIR || null
      const service = createToolchainService({
        allowedWorkspaces,
        profileDir,
        dshCli: typeof cfg.dshCli === 'string' ? cfg.dshCli : null,
        getAuthorizedWorkspaces: () => readAuthorizedWorkspacePaths(scope),
      })
      return registerConnectionRoutes(scope, service)
    })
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
  getTierPackageSpec,
  mergeKeyMap,
  planTierBootstrap,
  applyTierBootstrap,
  renderMinimalE2eConfig,
  renderMinimalE2eSpec,
  resolveEffectiveE2eConfigName,
  resolveToolchainPackageVersions,
  planCreate,
  applyCreate,
  CREATED_PLUGINS_DIR,
  listCreatedPrototypes,
  planGraduate,
  applyGraduate,
  applyProjectPlan,
  toPublicProjectPlan,
  validatePackageName,
  ISOLATION_BOUNDARY_NOTE,
  VERIFY_STAGES,
  VERIFY_STATUSES,
  evaluatePluginDeclaredCompat,
  planVerification,
  resolveE2eCliBin,
  runVerify,
  createToolchainService,
  CONNECTION_ROUTES,
  registerConnectionRoutes,
  collectRepro,
  redact,
}
