export const name: 'dsh-plugin-toolchain'
export const inject: readonly []

export interface ToolchainPluginConfig {
  skills?: boolean
  tools?: boolean
  skillEntry?: string
  ui?: boolean
  connection?: boolean
  allowedWorkspaces?: string[]
  profileDir?: string | null
  dshCli?: string | null
}

export function apply(ctx: unknown, config?: ToolchainPluginConfig): void

export const BUNDLED_SKILL_RANK: 600
export const SKILL_PROVIDER_NAME: 'dsh-plugin-toolchain'
export const DEFAULT_SKILL_ENTRY: string
export const DEFAULT_PROC_TIMEOUT_MS: 15000
export const DEFAULT_AUDIT_TIMEOUT_MS: 15000
export const MIN_AUDIT_TIMEOUT_MS: 1000
export const MAX_AUDIT_TIMEOUT_MS: 60000

export interface SkillCandidate {
  readonly name: string
  readonly description: string
  readonly whenToUse?: string
  readonly path?: string
  readonly invocation: {
    readonly modelInvocable: boolean
    readonly userInvocable: boolean
  }
  readonly provider: string
  readonly source: 'bundled'
  readonly rank: number
  readonly locator: string
  readonly resourceBase: {
    readonly kind: 'directory'
    readonly path: string
  }
}

export interface SkillDefinition extends Omit<SkillCandidate, 'rank' | 'locator'> {
  readonly content: string
}

export class ToolchainSkillProvider {
  readonly name: 'dsh-plugin-toolchain'
  constructor(entryPath?: string)
  list(): Promise<SkillCandidate[]>
  get(candidate?: Pick<SkillCandidate, 'name'>): Promise<SkillDefinition | undefined>
}

export function isSkillName(value: unknown): value is string
export function parseSkillFrontmatter(
  raw: string,
  label?: string,
): {
  name: string
  description: string
  whenToUse?: string
  content: string
}
export function readBundledSkill(entryPath?: string): {
  name: string
  description: string
  whenToUse?: string
  content: string
  entryPath: string
  skillDir: string
  raw: string
}
export function installBundledSkill(
  targetDir: string,
  options?: { force?: boolean; entryPath?: string },
): {
  name: string
  destDir: string
  destFile: string
  bytes: number
}

export interface AsyncCommandResult {
  status: number | null
  signal: NodeJS.Signals | null
  stdout: string
  stderr: string
  error: Error | null
}

export interface AsyncCommandOptions {
  env?: NodeJS.ProcessEnv
  cwd?: string
  signal?: AbortSignal
  timeoutMs?: number
  shell?: boolean
  replaceEnv?: boolean
  closeGraceMs?: number
  detached?: boolean
}

export interface ResolvedCliInfo {
  cli: string | null
  found: boolean
  source: 'explicit' | 'env' | 'path' | 'none'
}

export function createAbortError(message?: string, cause?: unknown): Error
export function createTimeoutError(command: string, timeoutMs: number): Error & { code: 'ETIMEDOUT' }
export function killProcessTree(
  child: unknown,
  options?: { taskkillTimeoutMs?: number },
): Promise<void>
export function runAsyncCommand(
  command: string,
  args?: readonly string[],
  options?: AsyncCommandOptions,
): Promise<AsyncCommandResult>
export function runAsyncDsh(
  dshCli: string,
  args?: readonly string[],
  options?: AsyncCommandOptions,
): Promise<AsyncCommandResult>
export function resolveExistingDshCli(
  explicitCli?: string | null,
  options?: { env?: NodeJS.ProcessEnv },
): ResolvedCliInfo

export type ToolchainLayerId = 'L0' | 'L1' | 'L2' | 'L3'

export interface ToolchainLayerInfo {
  readonly id: ToolchainLayerId
  readonly name: string
  readonly nameZh: string
  readonly summary: string
  readonly summaryZh: string
}

export interface ToolchainPackageInfo {
  readonly name: string
  readonly layer: ToolchainLayerId
  readonly tier: 'entry' | 'core' | 'tooling'
  readonly bundled: boolean
  readonly invoke: string
  readonly summary: string
  readonly summaryZh: string
}

export type ToolchainTierId = 'host' | 'minimal' | 'e2e'
export type BootstrapProfile = 'minimal' | 'e2e'

export interface ToolchainTierSpec {
  readonly id: ToolchainTierId
  readonly layerScope: readonly ToolchainLayerId[]
  readonly installTarget: 'dsh-profile' | 'plugin-repo'
  readonly extends?: 'minimal'
  readonly installCommand: string
  readonly packages: readonly string[]
  readonly extraPackages?: readonly string[]
  readonly externalPackages: readonly string[]
  readonly summary: string
  readonly summaryZh: string
}

export const TOOLCHAIN_LAYERS: readonly ToolchainLayerInfo[]
export const TOOLCHAIN_PACKAGES: readonly ToolchainPackageInfo[]
export const TOOLCHAIN_TIERS: Readonly<Record<ToolchainTierId, ToolchainTierSpec>>
export function formatPackageMatrix(packages?: readonly ToolchainPackageInfo[]): string
export function formatTiersSummary(tiers?: Readonly<Record<ToolchainTierId, ToolchainTierSpec>>): string

export const BOOTSTRAP_PROFILES: readonly BootstrapProfile[]
export const FALLBACK_PACKAGE_VERSIONS: Readonly<Record<string, string>>
export function resolveToolchainPackageVersions(): Record<string, string>
export function renderMinimalE2eConfig(): string
export function renderMinimalE2eSpec(): string

export interface TierBootstrapResult {
  resolvedDir: string
  profile: BootstrapProfile
  dryRun: boolean
  applied: boolean
  packageJsonPath: string
  packageJsonChanged: boolean
  addedDevDependencies: Record<string, string>
  updatedDevDependencies: Record<string, string>
  skippedDevDependencies: Record<string, string>
  addedScripts: Record<string, string>
  updatedScripts: Record<string, string>
  skippedScripts: Record<string, string>
  filesToCreate: Array<{ path: string; bytes: number }>
  skippedFiles: Array<{ path: string; reason: string }>
  nextSteps: string[]
}

export function planTierBootstrap(options?: {
  dir?: string
  profile?: BootstrapProfile
  force?: boolean
  baseCwd?: string | null
}): TierBootstrapResult

export function applyTierBootstrap(options?: {
  dir?: string
  profile?: BootstrapProfile
  dryRun?: boolean
  force?: boolean
  baseCwd?: string | null
}): TierBootstrapResult

export interface DiagnoseCheckItem {
  status: 'ok' | 'warn' | 'bad'
  name: string
  detail: string
  fix: string
}

export type DumpStatus = 'not_requested' | 'ok' | 'warnings' | 'skipped' | 'failed' | 'unavailable'

export interface DiagnoseResult {
  ok: boolean
  isProfileDir: boolean
  resolvedDir: string
  plugin: string | null
  issueCount: number
  noteCount: number
  issues: string[]
  notes: string[]
  checks: DiagnoseCheckItem[]
  dshVersion: string | null
  dumpStatus: DumpStatus
  dumpReason: string | null
  dumpWarnings: string[]
  summary: string
}

export type SecurityRiskLevel = 'none' | 'medium' | 'high'

export interface SecuritySummary {
  risk: SecurityRiskLevel
  fileCount: number
  unpackedBytes: number
  nativeBinaryCount: number
  disguisedBinaryCount: number
  wasmCount: number
  scriptExecutableCount: number
  hasInstallScript: boolean
  hasNodeModulesInTarball: boolean
  nativeDeps: string[]
  findingCount: number
}

export interface PublishCheckItem {
  status: 'ok' | 'warn' | 'error'
  name: string
  detail: string
  fix: string
}

export interface PublishCheckResult {
  ok: boolean
  resolvedDir: string
  mode: 'static' | 'pack'
  packSkippedNote: string | null
  errorCount: number
  warningCount: number
  errors: string[]
  warnings: string[]
  checks: PublishCheckItem[]
  security: SecuritySummary | null
  summary: string
}

export interface AuditInstallScripts {
  preinstall?: string
  install?: string
  postinstall?: string
}

export interface AuditNativeBinaryItem {
  path: string
  bytes: number
  format: string | null
  ext: string | null
  byMagic: boolean
  byExt: boolean
  disguised: boolean
}

export interface AuditDisguisedBinaryItem {
  path: string
  bytes: number
  format: string | null
  ext: string | null
}

export interface AuditWasmFileItem {
  path: string
  bytes: number
  format: string
  byMagic: boolean
  byExt: boolean
}

export interface AuditScriptExecutableItem {
  path: string
  bytes: number
  ext: string | null
  shebang: string | null
  reason: string
}

export interface AuditTransitiveHit {
  name: string
  version: string
  depth: number
  optional: boolean
  path: string[]
  scripts: AuditInstallScripts
  implicitGyp: boolean
}

export interface AuditTransitiveInstallScriptsReport {
  checkedCount: number
  hitCount: number
  hits: AuditTransitiveHit[]
  truncated: boolean
  errorCount: number
  errors: string[]
  complete: boolean
}

export interface AuditFindingItem {
  severity: 'high' | 'medium' | 'info'
  code: string
  path: string
  detail: string
}

export interface AuditPackageResult {
  ok: boolean
  target: string
  mode: 'npm' | 'dir'
  packageName: string | null
  version: string | null
  risk: SecurityRiskLevel
  unpackedBytes: number
  fileCount: number
  nativeBinaries: AuditNativeBinaryItem[]
  disguisedBinaries: AuditDisguisedBinaryItem[]
  wasmFiles: AuditWasmFileItem[]
  scriptExecutables: AuditScriptExecutableItem[]
  installScripts: AuditInstallScripts
  hasNodeModulesInTarball: boolean
  hasSourceMap: boolean
  nativeDeps: string[]
  transitiveInstallScripts: AuditTransitiveInstallScriptsReport | null
  publishCheck: {
    errors: string[]
    warnings: string[]
  }
  findings: AuditFindingItem[]
  summary: string
}

export interface PluginManifestInspection {
  name: string | null
  version: string | null
  enginesDsh: string | null
  enginesNode: string | null
  hasBundle: boolean
  patchPath: string | null
  patchExists: boolean
  hasClient: boolean
  clientEntry: string | null
  clientExists: boolean
  testedOn: string[]
  issues: string[]
}

export interface CompatManifestResult {
  ok: boolean
  mode: 'manifest'
  verdict: 'OK' | 'INVALID_MANIFEST'
  summary: string
  resolvedDir: string
  manifest: PluginManifestInspection
}

export interface CompatRuntimeCapabilities {
  hasDumpConfig: boolean
  hasDumpConfigSchema: boolean
  hasPluginCommand: boolean
  enginesRange: string
  testedOn: string[]
  satisfiesRange: boolean
}

export interface CompatRuntimeResult {
  ok: boolean
  mode: 'runtime'
  verdict: 'OK' | 'COMPATIBLE_UNTESTED' | 'UNSUPPORTED' | 'UNKNOWN' | 'UNAVAILABLE'
  summary: string
  dshCli: string | null
  cliSource: 'explicit' | 'env' | 'path' | 'none'
  version: string | null
  capabilities: CompatRuntimeCapabilities
}

export type CompatResult = CompatManifestResult | CompatRuntimeResult

export interface PreflightProblem {
  type: string
  pkg: string
  detail: string
}

export interface PreflightResult {
  ok: boolean
  status: 'ok' | 'mismatch' | 'skipped_no_node_modules'
  checked: boolean
  resolvedDir: string
  platform: string
  hasNodeModules: boolean
  problemCount: number
  problems: PreflightProblem[]
  summary: string
}

export const AUDIT_OUTPUT_SCHEMA: Readonly<Record<string, unknown>>
export const SECURITY_SUMMARY_SCHEMA: Readonly<Record<string, unknown>>
export const TOOL_OUTPUT_SCHEMAS: Readonly<{
  dsh_toolchain_diagnose: Record<string, unknown>
  dsh_toolchain_publish_check: Record<string, unknown>
  dsh_toolchain_compat: Record<string, unknown>
  dsh_toolchain_preflight: Record<string, unknown>
  dsh_toolchain_audit_package: Record<string, unknown>
  dsh_toolchain_project_plan: Record<string, unknown>
  dsh_toolchain_verify_plan: Record<string, unknown>
}>

export function validateAuditRegistryUrl(rawUrl?: string | null, field?: string): string
export function summarizeSecurityReport(sec: unknown): SecuritySummary | null
export function validateToolArgs(schema: Record<string, unknown>, args: unknown): Record<string, unknown>
export function isFullAbsolutePath(value: unknown, platform?: NodeJS.Platform): boolean
export function resolveSessionCwd(ctx: unknown, exec?: unknown): string | null
export function resolveTargetDir(
  rawValue: unknown,
  options?: {
    field?: string
    baseCwd?: string | null
    allowDefault?: boolean
    platform?: NodeJS.Platform
  },
): string

export function runDiagnose(options?: {
  profileDir?: string
  plugin?: string | null
  dshCli?: string | null
  dump?: boolean
  baseCwd?: string | null
  signal?: AbortSignal
  timeoutMs?: number
  env?: NodeJS.ProcessEnv
}): Promise<DiagnoseResult>

export function runPublishCheck(options?: {
  dir?: string
  pack?: boolean
  baseCwd?: string | null
}): PublishCheckResult

export function runAuditPackage(options?: {
  packageSpec?: string
  dir?: string
  depsTree?: boolean
  registry?: string
  timeoutMs?: number
  baseCwd?: string | null
  signal?: AbortSignal
  fetchImpl?: typeof fetch
}): Promise<AuditPackageResult>

export function runCompat(options: {
  mode: 'runtime'
  dshCli?: string | null
  signal?: AbortSignal
  timeoutMs?: number
  env?: NodeJS.ProcessEnv
}): Promise<CompatRuntimeResult>
export function runCompat(options?: {
  mode?: 'manifest'
  dir?: string
  baseCwd?: string | null
  signal?: AbortSignal
}): Promise<CompatManifestResult>
export function runCompat(options?: {
  mode?: 'manifest' | 'runtime'
  dir?: string
  dshCli?: string | null
  baseCwd?: string | null
  signal?: AbortSignal
  timeoutMs?: number
  env?: NodeJS.ProcessEnv
}): Promise<CompatResult>

export function runPreflight(options?: {
  dir?: string
  baseCwd?: string | null
}): PreflightResult

export interface ReadOnlyToolDefinition<TOutput = unknown> {
  name: string
  description: string
  parameters: Record<string, unknown>
  timeoutMs?: number
  output: {
    schema: Record<string, unknown>
    render(args: unknown, value: TOutput): Array<{ type: 'text'; text: string }>
  }
  isConcurrencySafe: (args?: unknown) => boolean
  execute(args: unknown, exec?: { signal?: AbortSignal; cwd?: string; agent?: unknown }): Promise<TOutput>
  presentCall(args: unknown): {
    card: 'generic'
    kind: 'read'
    title: string
    rawInput?: unknown
  }
}

export function createToolchainTools(ctx?: unknown): ReadOnlyToolDefinition<unknown>[]
export function registerToolchainTools(ctx: unknown): () => void

export const CREATED_PLUGINS_DIR: string
export const ISOLATION_BOUNDARY_NOTE: string

export type VerifyStage = 'static' | 'unit' | 'load' | 'e2e'
export type VerifyStatus =
  | 'passed'
  | 'partial'
  | 'failed'
  | 'warning'
  | 'skipped'
  | 'unsupported'
  | 'unknown'
  | 'cancelled'
  | 'timed_out'

export const VERIFY_STAGES: readonly VerifyStage[]
export const VERIFY_STATUSES: readonly VerifyStatus[]
export const CONNECTION_ROUTES: Readonly<{
  overview: string
  audit: string
  inspectProject: string
  prototypes: string
  projectPlan: string
  verifyPlan: string
}>

export interface KeyMapMergeResult {
  merged: Record<string, string>
  added: Record<string, string>
  updated: Record<string, string>
  skipped: Record<string, string>
}

export function resolveEffectiveE2eConfigName(dir?: string | null): 'dsh-e2e.config.mjs' | 'e2e.config.mjs'
export function mergeKeyMap(
  existing: Record<string, string> | null | undefined,
  existingAlt: Record<string, string> | null | undefined,
  desired: Record<string, string>,
  options?: { force?: boolean },
): KeyMapMergeResult
export function getTierPackageSpec(
  profile?: BootstrapProfile,
  options?: { e2eConfigName?: string },
): {
  profile: BootstrapProfile
  e2eConfigName: string
  devDependencies: Record<string, string>
  scripts: Record<string, string>
}

export interface ProjectFileChange {
  path: string
  operation: 'create' | 'merge' | 'preserve'
  bytes: number
  sha256?: string
  note?: string
}

export interface ProjectDependencyChange {
  name: string
  version: string
  section: 'dependencies' | 'devDependencies'
  operation: 'add' | 'preserve' | 'update'
}

export interface ProjectPlanWarning {
  code: string
  detail: string
}

export interface ProjectPlanConflict {
  path: string
  reason: string
}

export interface UnresolvedIdentityReference {
  file: string
  line: number
  token: string
  snippet: string
}

export type PublicTierBootstrapPlan = Omit<
  TierBootstrapResult,
  'resolvedDir' | 'packageJsonPath'
>

export interface ProjectPlanWrite {
  readonly path: string
  readonly operation: 'create' | 'merge' | 'preserve'
  readonly content: string | Buffer
  readonly encoding?: 'buffer'
}

export interface PublicProjectPlan {
  ok: boolean
  kind: 'create' | 'graduate' | 'init'
  target: string
  source: string | null
  packageName: string
  bundleId: string
  profile: BootstrapProfile
  files: ProjectFileChange[]
  dependencies: ProjectDependencyChange[]
  warnings: ProjectPlanWarning[]
  conflicts: ProjectPlanConflict[]
  unresolvedReferences: UnresolvedIdentityReference[]
  nextSteps: string[]
  recommendedCommand: string
  template?: string
  slot?: string | null
  hasClient?: boolean
  prototypeId?: string
  oldPackageName?: string | null
  rowIdMap?: Record<string, string>
  sourceComplete?: boolean | 'unknown'
  buildReproducible?: boolean | 'unknown'
  originalPrototypePreserved?: boolean
  liveProfileUnchanged?: boolean
  publishingDisabled?: boolean
  preservedScripts?: Record<string, string>
  preservedDevDependencies?: Record<string, string>
}

export interface ExecutableProjectPlan extends PublicProjectPlan {
  readonly _writes: readonly ProjectPlanWrite[]
}

export type ProjectPlan = PublicProjectPlan

export interface ProjectPlanApplyResult extends PublicProjectPlan {
  dryRun: boolean
  applied: boolean
  writtenFiles?: string[]
  preservedFiles?: string[]
  verifiedCount?: number
}

export interface PrototypeInfo {
  id: string
  dir?: string
  valid: boolean
  packageName: string | null
  version: string | null
  description: string | null
  isReservedLocalName: boolean
  hasPatch: boolean
  hasHostEntry: boolean
  hasClientEntry: boolean
  sourceComplete: boolean | 'unknown'
  buildReproducible: boolean | 'unknown'
}

export interface PrototypeListingResult {
  workspaceDir: string
  prototypesRoot: string
  exists: boolean
  prototypes: PrototypeInfo[]
}

export interface CreateProjectOptions {
  dir?: string
  name?: string
  template?: 'host-tool' | 'ui-panel' | 'fullstack'
  id?: string
  slot?: string
  profile?: BootstrapProfile
  dryRun?: boolean
  force?: boolean
  baseCwd?: string | null
}

export interface GraduateProjectOptions {
  prototypeId?: string
  sourceDir?: string
  workspaceDir?: string
  targetDir?: string
  name?: string
  profile?: BootstrapProfile
  dryRun?: boolean
  force?: boolean
  baseCwd?: string | null
}

export function planCreate(options?: CreateProjectOptions): ExecutableProjectPlan
export function applyCreate(options?: CreateProjectOptions): ProjectPlanApplyResult
export function listCreatedPrototypes(options?: {
  workspaceDir?: string
  baseCwd?: string | null
}): PrototypeListingResult
export function planGraduate(options?: GraduateProjectOptions): ExecutableProjectPlan
export function applyGraduate(options?: GraduateProjectOptions): ProjectPlanApplyResult
export function applyProjectPlan(
  plan: ExecutableProjectPlan,
  options?: { dryRun?: boolean; force?: boolean },
): ProjectPlanApplyResult
export function toPublicProjectPlan<T extends PublicProjectPlan>(plan: T): Omit<T, '_writes'>
export function validatePackageName(name: string): string

export interface DeclaredCompatResult {
  status: 'passed' | 'failed' | 'warning' | 'unknown'
  enginesDsh: string | null
  runtimeVersion: string | null
  detail: string
}

export interface E2eCliResolution {
  resolvable: boolean
  binPath: string | null
  source: 'target-workspace' | 'toolchain-env' | 'missing'
}

export interface VerifyPlan {
  ok: boolean
  mode?: 'plan'
  resolvedDir: string
  pluginName: string | null
  pluginVersion: string | null
  requestedStages: VerifyStage[]
  executesTargetCode: boolean
  isolationBoundaryNote: string
  stages: {
    static: {
      stage: 'static'
      level: 'V0'
      requested: boolean
      executesTargetCode: false
      ready: boolean
      reason: string
    }
    unit: {
      stage: 'unit'
      level: 'V1'
      requested: boolean
      executesTargetCode: true
      ready: boolean
      testFileCount: number
      testFiles: string[]
      reason: string
    }
    load: {
      stage: 'load'
      level: 'V2'
      requested: boolean
      executesTargetCode: true
      ready: boolean
      isolatedEnvAvailable: boolean
      isolatedEnvSource: string
      dshCliAvailable: boolean
      dshCli?: string | null
      reason: string
    }
    e2e: {
      stage: 'e2e'
      level: 'V3'
      requested: boolean
      executesTargetCode: true
      ready: boolean
      e2eConfig: string | null
      e2ePackageAvailable: boolean
      reason: string
    }
  }
  warnings: string[]
  recommendedCommands: {
    static: string
    unitAndLoad: string
    e2e: string
  }
}

export interface VerifyStaticStageResult {
  stage: 'static'
  level: 'V0'
  status: VerifyStatus
  durationMs: number
  structure: {
    status: 'passed' | 'failed'
    issues: string[]
    manifest: PluginManifestInspection
  }
  declaredCompat: DeclaredCompatResult
  publishCheck: {
    status: VerifyStatus
    privateRepo: boolean
    errorCount: number
    warningCount: number
    errors: string[]
    warnings: string[]
  }
  preflight: {
    status: 'passed' | 'failed' | 'skipped'
    checked: boolean
    problemCount: number
    problems: PreflightProblem[]
  }
}

export interface VerifyUnitStageResult {
  stage: 'unit'
  level: 'V1'
  status: VerifyStatus
  durationMs: number
  exitCode?: number | null
  testFiles: string[]
  detail: string
  output: string
  truncated: boolean
}

export interface VerifyLoadStageResult {
  stage: 'load'
  level: 'V2'
  status: VerifyStatus
  durationMs: number
  layers: {
    runtime: { status: VerifyStatus; detail: string }
    plugin: {
      status: VerifyStatus
      bundleDiscovered: boolean
      expectedRowFound: boolean | 'unknown'
      hostImported?: boolean
      hostActivated: boolean
      disposedCleanly?: boolean
      clientActivationInspected?: boolean
      registeredTools?: string[]
      registeredSkillProviders?: string[]
      registeredRoutes?: string[]
      profileCheck?: {
        status: VerifyStatus
        diagnoseIssueCount?: number
        diagnoseIssues?: string[]
        dumpExitCode?: number | null
        expectedRowFound?: boolean | 'unknown'
        detail: string
      }
      issues?: string[]
      error?: string | null
    }
    behavior: { status: VerifyStatus; detail: string }
  }
  cleanup: { status: VerifyStatus; detail: string }
}

export interface VerifyE2eStageResult {
  stage: 'e2e'
  level: 'V3'
  status: VerifyStatus
  durationMs: number
  exitCode?: number | null
  configFile?: string
  detail: string
  output: string
  truncated: boolean
}

export interface VerifyReport {
  ok: boolean
  status: VerifyStatus
  resolvedDir: string
  stagesRequested: VerifyStage[]
  executesTargetCode: boolean
  isolationBoundaryNote: string
  durationMs: number
  results: {
    static?: VerifyStaticStageResult
    unit?: VerifyUnitStageResult
    load?: VerifyLoadStageResult
    e2e?: VerifyE2eStageResult
  }
}

export function resolveE2eCliBin(targetDir: string): E2eCliResolution
export function evaluatePluginDeclaredCompat(
  pluginDir: string,
  runtimeVersion: string | null,
): DeclaredCompatResult
export function planVerification(options?: {
  dir?: string
  baseCwd?: string | null
  stages?: VerifyStage[]
  dshCli?: string | null
}): VerifyPlan
export function runVerify(options: {
  dir?: string
  baseCwd?: string | null
  stages?: VerifyStage[]
  planOnly: true
  dshCli?: string | null
  timeoutMs?: number
  signal?: AbortSignal
}): Promise<VerifyPlan>
export function runVerify(options?: {
  dir?: string
  baseCwd?: string | null
  stages?: VerifyStage[]
  planOnly?: false
  dshCli?: string | null
  timeoutMs?: number
  signal?: AbortSignal
}): Promise<VerifyReport>
export function runVerify(options?: {
  dir?: string
  baseCwd?: string | null
  stages?: VerifyStage[]
  planOnly?: boolean
  dshCli?: string | null
  timeoutMs?: number
  signal?: AbortSignal
}): Promise<VerifyPlan | VerifyReport>

export interface ServiceAuditEnvelope {
  ok: boolean
  source: 'local' | 'registry'
  packageName: string | null
  resolvedVersion: string | null
  resolvedSpec: string
  networkUsed: boolean
  targetCodeExecuted: false
  dependencyScanComplete: boolean | null
  risk: 'clean' | 'review' | 'native_code' | 'incomplete' | 'error'
  fileCount: number
  unpackedBytes: number
  nativeBinaryCount: number
  disguisedBinaryCount: number
  wasmCount: number
  findingCount: number
  findings: AuditFindingItem[]
  publishErrors: string[]
  publishWarnings: string[]
  transitiveInstallScripts: AuditTransitiveInstallScriptsReport | null
  summary: string
  auditedAt: string
}

export interface ServiceOverview {
  ok: true
  workspaces: Array<{
    workspaceId: string
    label: string
    hasCreatedPrototypes: boolean
  }>
  projects: Array<{
    projectId: string
    workspaceId: string
    label: string
    name: string
    version: string | null
    isDshBundle: boolean
  }>
  recentReports: Array<{
    kind: 'audit' | 'project'
    label: string
    risk: string
    ok: boolean
    source: string
    auditedAt: string
  }>
  cachedPackages: string[]
}

export interface ServiceProjectInspection {
  ok: boolean
  projectId: string
  label: string
  name: string | null
  version: string | null
  targetCodeExecuted: false
  checks: {
    structure: {
      status: 'passed' | 'failed'
      issues: string[]
      hasBundlePatch: boolean
      hasClient: boolean
    }
    declaredCompat: DeclaredCompatResult
    releaseReadiness: {
      status: VerifyStatus
      privateRepo: boolean
      errorCount: number
      warningCount: number
      errors: string[]
      warnings: string[]
    }
    preflight: {
      status: 'passed' | 'failed' | 'skipped'
      problemCount: number
      problems: PreflightProblem[]
    }
    verification: {
      status: 'skipped'
      unitTestCount: number
      loadReady: boolean
      recommendedCommand: string
    }
  }
  checkedAt: string
}

export interface ToolchainServiceOptions {
  allowedWorkspaces?: string[]
  profileDir?: string | null
  dshCli?: string | null
  getAuthorizedWorkspaces?: (() => string[]) | null
  fetchImpl?: typeof fetch | null
  registry?: string | null
}

export interface ToolchainService {
  getOverview(): ServiceOverview
  getCachedAudit(packageName: string): ServiceAuditEnvelope | null
  auditPackage(options?: {
    packageSpec?: string
    bundleName?: string
    depsTree?: boolean
    timeoutMs?: number
    signal?: AbortSignal
  }): Promise<ServiceAuditEnvelope>
  inspectProject(options?: {
    projectId: string
    signal?: AbortSignal
  }): Promise<ServiceProjectInspection>
  listPrototypes(options?: { workspaceId: string }): {
    ok: true
    workspaceId: string
    workspaceLabel: string
    exists: boolean
    prototypes: Array<Omit<PrototypeInfo, 'dir'>>
  }
  planProject(params?: {
    action: 'create' | 'graduate' | 'init'
    workspaceId?: string
    projectId?: string
    name?: string
    template?: 'host-tool' | 'ui-panel' | 'fullstack'
    prototypeId?: string
    targetName?: string
    profile?: BootstrapProfile
  }):
    | PublicProjectPlan
    | (PublicTierBootstrapPlan & { ok: true; kind: 'init'; projectId: string; target: string })
  planVerification(options?: {
    projectId: string
    stages?: VerifyStage[]
  }): VerifyPlan & { projectId: string; label: string }
}

export function createToolchainService(options?: ToolchainServiceOptions): ToolchainService
export function registerConnectionRoutes(ctx: unknown, service: ToolchainService): () => void

export function collectRepro(options?: {
  out?: string
  plugin?: string | null
  profileDir?: string | null
  dshCli?: string | null
  logs?: string | null
  note?: string | null
}): { dir: string; files: string[] }

export function redact<T>(value: T): T
