export const name: 'dsh-plugin-toolchain'
export const inject: readonly []

export interface ToolchainPluginConfig {
  skills?: boolean
  tools?: boolean
  skillEntry?: string
}

export function apply(ctx: unknown, config?: ToolchainPluginConfig): void

export const BUNDLED_SKILL_RANK: 600
export const SKILL_PROVIDER_NAME: 'dsh-plugin-toolchain'
export const DEFAULT_SKILL_ENTRY: string
export const DEFAULT_PROC_TIMEOUT_MS: 15000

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
  closeGraceMs?: number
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

export interface ToolchainPackageInfo {
  readonly name: string
  readonly tier: 'entry' | 'core' | 'tooling'
  readonly bundled: boolean
  readonly invoke: string
  readonly summary: string
  readonly summaryZh: string
}

export const TOOLCHAIN_PACKAGES: readonly ToolchainPackageInfo[]
export function formatPackageMatrix(packages?: readonly ToolchainPackageInfo[]): string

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

export const TOOL_OUTPUT_SCHEMAS: Readonly<{
  dsh_toolchain_diagnose: Record<string, unknown>
  dsh_toolchain_publish_check: Record<string, unknown>
  dsh_toolchain_compat: Record<string, unknown>
  dsh_toolchain_preflight: Record<string, unknown>
}>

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

export function createToolchainTools(ctx?: unknown): [
  ReadOnlyToolDefinition<DiagnoseResult>,
  ReadOnlyToolDefinition<PublishCheckResult>,
  ReadOnlyToolDefinition<CompatResult>,
  ReadOnlyToolDefinition<PreflightResult>,
]
export function registerToolchainTools(ctx: unknown): () => void

export function collectRepro(options?: {
  out?: string
  plugin?: string | null
  profileDir?: string | null
  dshCli?: string | null
  logs?: string | null
  note?: string | null
}): { dir: string; files: string[] }

export function redact<T>(value: T): T
