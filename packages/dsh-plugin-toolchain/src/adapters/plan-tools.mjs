// 新增的两个严格只读规划 Agent 工具：
// - dsh_toolchain_project_plan: 发现创造模式原型、规划 create/init/graduate 变更摘要（零写盘）
// - dsh_toolchain_verify_plan: 静态检查目标工程验证就绪度并返回推荐验证命令（零执行目标代码）

import { planTierBootstrap } from '../bootstrap.mjs'
import { planCreate } from '../project/create.mjs'
import { listCreatedPrototypes, planGraduate } from '../project/graduate.mjs'
import { toPublicProjectPlan } from '../project/plan.mjs'
import { VERIFY_STAGES, planVerification } from '../verify/plan.mjs'

const NULLABLE_STRING = { oneOf: [{ type: 'string' }, { type: 'null' }] }

export const PLAN_TOOL_OUTPUT_SCHEMAS = Object.freeze({
  dsh_toolchain_project_plan: {
    type: 'object',
    additionalProperties: false,
    properties: {
      ok: { type: 'boolean' },
      action: { type: 'string', enum: ['list_prototypes', 'create', 'init', 'graduate'] },
      target: NULLABLE_STRING,
      summary: { type: 'string' },
      recommendedCommand: NULLABLE_STRING,
      fileCount: { type: 'integer' },
      conflictCount: { type: 'integer' },
      warningCount: { type: 'integer' },
      unresolvedReferenceCount: { type: 'integer' },
      prototypeCount: { type: 'integer' },
      prototypes: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            id: { type: 'string' },
            packageName: NULLABLE_STRING,
            valid: { type: 'boolean' },
            hasClientEntry: { type: 'boolean' },
          },
          required: ['id', 'packageName', 'valid', 'hasClientEntry'],
        },
      },
      warnings: { type: 'array', items: { type: 'string' } },
      conflicts: { type: 'array', items: { type: 'string' } },
      nextSteps: { type: 'array', items: { type: 'string' } },
    },
    required: [
      'ok',
      'action',
      'target',
      'summary',
      'recommendedCommand',
      'fileCount',
      'conflictCount',
      'warningCount',
      'unresolvedReferenceCount',
      'prototypeCount',
      'prototypes',
      'warnings',
      'conflicts',
      'nextSteps',
    ],
  },
  dsh_toolchain_verify_plan: {
    type: 'object',
    additionalProperties: false,
    properties: {
      ok: { type: 'boolean' },
      resolvedDir: { type: 'string' },
      pluginName: NULLABLE_STRING,
      pluginVersion: NULLABLE_STRING,
      executesTargetCode: { type: 'boolean' },
      isolationBoundaryNote: { type: 'string' },
      staticReady: { type: 'boolean' },
      unitReady: { type: 'boolean' },
      unitTestCount: { type: 'integer' },
      loadReady: { type: 'boolean' },
      e2eReady: { type: 'boolean' },
      warnings: { type: 'array', items: { type: 'string' } },
      recommendedCommand: { type: 'string' },
      summary: { type: 'string' },
    },
    required: [
      'ok',
      'resolvedDir',
      'pluginName',
      'pluginVersion',
      'executesTargetCode',
      'isolationBoundaryNote',
      'staticReady',
      'unitReady',
      'unitTestCount',
      'loadReady',
      'e2eReady',
      'warnings',
      'recommendedCommand',
      'summary',
    ],
  },
})

function runListPrototypesAction(args, baseCwd) {
  const listing = listCreatedPrototypes({ workspaceDir: args.dir, baseCwd })
  const prototypes = listing.prototypes.map((p) => ({
    id: p.id,
    packageName: p.packageName,
    valid: p.valid,
    hasClientEntry: p.hasClientEntry,
  }))
  return {
    ok: true,
    action: 'list_prototypes',
    target: listing.workspaceDir,
    summary: `Found ${prototypes.length} Create Mode prototype(s) in ${listing.prototypesRoot}`,
    recommendedCommand: prototypes.length
      ? `npx dsh-plugin-toolchain graduate ${prototypes[0].id} --dir ./dsh-${prototypes[0].id} --dry-run`
      : 'npx dsh-plugin-toolchain graduate --list',
    fileCount: 0,
    conflictCount: 0,
    warningCount: 0,
    unresolvedReferenceCount: 0,
    prototypeCount: prototypes.length,
    prototypes,
    warnings: [],
    conflicts: [],
    nextSteps: prototypes.length
      ? [`Run graduate --dry-run on one of: ${prototypes.map((p) => p.id).join(', ')}`]
      : ['Create a prototype in DSH Create Mode or use `dsh-plugin-toolchain create <name>`'],
  }
}

function buildCommonPlanOutput(action, plan, summary, extra = {}) {
  return {
    ok: plan.ok,
    action,
    target: plan.target,
    summary,
    recommendedCommand: plan.recommendedCommand,
    fileCount: plan.files.length,
    conflictCount: plan.conflicts.length,
    warningCount: plan.warnings.length,
    unresolvedReferenceCount: 0,
    prototypeCount: 0,
    prototypes: [],
    warnings: plan.warnings.map((w) => w.detail),
    conflicts: plan.conflicts.map((c) => `${c.path}: ${c.reason}`),
    nextSteps: plan.nextSteps,
    ...extra,
  }
}

function runCreatePlanAction(args, baseCwd) {
  const plan = toPublicProjectPlan(
    planCreate({
      dir: args.dir,
      name: args.name,
      template: args.template || 'host-tool',
      profile: args.profile || 'minimal',
      baseCwd,
    }),
  )
  const summary = `Create plan (${plan.template}/${plan.profile}) for ${plan.packageName}: ${plan.files.length} file(s), ${plan.conflicts.length} conflict(s)`
  return buildCommonPlanOutput('create', plan, summary)
}

function runGraduatePlanAction(args, baseCwd) {
  const plan = toPublicProjectPlan(
    planGraduate({
      prototypeId: args.prototypeId,
      workspaceDir: args.workspaceDir,
      targetDir: args.dir,
      name: args.name,
      profile: args.profile || 'minimal',
      baseCwd,
    }),
  )
  const summary = `Graduate plan ${plan.oldPackageName || plan.prototypeId} -> ${plan.packageName}: ${plan.files.length} file(s), ${plan.unresolvedReferences.length} unresolved ref(s)`
  return buildCommonPlanOutput('graduate', plan, summary, {
    unresolvedReferenceCount: plan.unresolvedReferences.length,
    prototypeCount: 1,
    prototypes: [
      {
        id: plan.prototypeId,
        packageName: plan.oldPackageName,
        valid: true,
        hasClientEntry: plan.files.some((f) => f.path === 'client.js'),
      },
    ],
  })
}

function runInitPlanAction(args, baseCwd) {
  const raw = planTierBootstrap({ dir: args.dir, profile: args.profile || 'minimal', baseCwd })
  return {
    ok: true,
    action: 'init',
    target: raw.resolvedDir,
    summary: `Init plan (${raw.profile}) for ${raw.resolvedDir}: +${Object.keys(raw.addedDevDependencies).length} devDep(s), +${raw.filesToCreate.length} file(s)`,
    recommendedCommand: `npx dsh-plugin-toolchain init --dir ${JSON.stringify(raw.resolvedDir)} --profile ${raw.profile}`,
    fileCount: raw.filesToCreate.length + (raw.packageJsonChanged ? 1 : 0),
    conflictCount: 0,
    warningCount: 0,
    unresolvedReferenceCount: 0,
    prototypeCount: 0,
    prototypes: [],
    warnings: [],
    conflicts: [],
    nextSteps: raw.nextSteps,
  }
}

const PROJECT_PLAN_ACTIONS = {
  list_prototypes: runListPrototypesAction,
  create: runCreatePlanAction,
  graduate: runGraduatePlanAction,
  init: runInitPlanAction,
}

export function runProjectPlanTool(args = {}, { baseCwd = null } = {}) {
  const action = args.action || 'list_prototypes'
  const handler = PROJECT_PLAN_ACTIONS[action]
  if (!handler) throw new Error(`Unsupported action ${JSON.stringify(action)}`)
  return handler(args, baseCwd)
}

export function runVerifyPlanTool(args = {}, { baseCwd = null } = {}) {
  const stages =
    Array.isArray(args.stages) && args.stages.length > 0 ? args.stages : ['static', 'unit', 'load']
  const plan = planVerification({ dir: args.dir, baseCwd, stages, dshCli: args.dshCli || null })
  const recommendedCommand = stages.includes('e2e')
    ? plan.recommendedCommands.e2e
    : stages.includes('unit') || stages.includes('load')
      ? plan.recommendedCommands.unitAndLoad
      : plan.recommendedCommands.static
  return {
    ok: plan.ok,
    resolvedDir: plan.resolvedDir,
    pluginName: plan.pluginName,
    pluginVersion: plan.pluginVersion,
    executesTargetCode: plan.executesTargetCode,
    isolationBoundaryNote: plan.isolationBoundaryNote,
    staticReady: plan.stages.static.ready,
    unitReady: plan.stages.unit.ready,
    unitTestCount: plan.stages.unit.testFileCount,
    loadReady: plan.stages.load.ready,
    e2eReady: plan.stages.e2e.ready,
    warnings: plan.warnings,
    recommendedCommand,
    summary: `Verify plan for ${plan.pluginName || plan.resolvedDir}: static=${plan.stages.static.ready}, unit=${plan.stages.unit.testFileCount} file(s), load=${plan.stages.load.ready}, e2e=${plan.stages.e2e.ready}`,
  }
}

export function buildPlanningToolDefs({ ctx, buildToolDef, resolveSessionCwd }) {
  return [
    buildToolDef({
      name: 'dsh_toolchain_project_plan',
      description:
        'Read-only project planner: discover .dsh-created-plugins prototypes or preview a create / graduate / init plan without writing files.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          action: {
            type: 'string',
            enum: ['list_prototypes', 'create', 'init', 'graduate'],
            description: 'Planning action to preview (read-only, never writes files).',
          },
          dir: { type: 'string', description: 'Target directory or workspace directory.' },
          workspaceDir: {
            type: 'string',
            description: 'Workspace containing .dsh-created-plugins (for action="graduate").',
          },
          prototypeId: {
            type: 'string',
            description: 'Prototype folder name under .dsh-created-plugins.',
          },
          name: { type: 'string', description: 'Target npm package name (for create/graduate).' },
          template: {
            type: 'string',
            enum: ['host-tool', 'ui-panel', 'fullstack'],
            description: 'Scaffold template (for action="create", default "host-tool").',
          },
          profile: {
            type: 'string',
            enum: ['minimal', 'e2e'],
            description: 'Toolchain profile tier (default "minimal").',
          },
        },
        required: ['action'],
      },
      outputSchema: PLAN_TOOL_OUTPUT_SCHEMAS.dsh_toolchain_project_plan,
      timeoutMs: 15000,
      isConcurrencySafe: () => true,
      run: (args, exec) => runProjectPlanTool(args, { baseCwd: resolveSessionCwd(ctx, exec) }),
      present: (a) => ({
        title: `Plan DSH plugin project (${a.action || 'list_prototypes'})`,
        rawInput: a.name || a.prototypeId || a.dir || undefined,
      }),
    }),
    buildToolDef({
      name: 'dsh_toolchain_verify_plan',
      description:
        'Read-only verification planner: check static, unit, isolated load, and E2E readiness for a DSH plugin repo without executing target code.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          dir: {
            type: 'string',
            description: 'Target DSH plugin directory (defaults to session cwd).',
          },
          stages: {
            type: 'array',
            items: { type: 'string', enum: [...VERIFY_STAGES] },
            description: 'Stages to plan (subset of static, unit, load, e2e).',
          },
          dshCli: { type: 'string', description: 'Optional dsh CLI command or path.' },
        },
      },
      outputSchema: PLAN_TOOL_OUTPUT_SCHEMAS.dsh_toolchain_verify_plan,
      timeoutMs: 15000,
      isConcurrencySafe: () => true,
      run: (args, exec) => runVerifyPlanTool(args, { baseCwd: resolveSessionCwd(ctx, exec) }),
      present: (a) => ({
        title: 'Plan DSH plugin verification',
        rawInput: a.dir || undefined,
      }),
    }),
  ]
}
