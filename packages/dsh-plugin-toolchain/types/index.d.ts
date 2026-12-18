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

export const TOOL_OUTPUT_SCHEMAS: Readonly<Record<string, Record<string, unknown>>>
export function validateToolArgs(schema: Record<string, unknown>, args: unknown): Record<string, unknown>

export function runDiagnose(options?: {
  profileDir?: string
  plugin?: string | null
  dshCli?: string | null
  dump?: boolean
}): Record<string, unknown>

export function runPublishCheck(options?: {
  dir?: string
  pack?: boolean
}): Record<string, unknown>

export function runCompat(options?: {
  mode?: 'check' | 'version' | 'fingerprint' | 'manifest' | null
  dshCli?: string | null
  profile?: string
  pluginDir?: string | null
}): Record<string, unknown>

export function runPreflight(options?: { dir?: string }): Record<string, unknown>

export interface ReadOnlyToolDefinition {
  name: string
  description: string
  parameters: Record<string, unknown>
  output: {
    schema: Record<string, unknown>
    render(args: unknown, value: unknown): Array<{ type: 'text'; text: string }>
  }
  isConcurrencySafe: (args?: unknown) => boolean
  execute(args: unknown, exec?: { signal?: AbortSignal }): Promise<Record<string, unknown>>
  presentCall(args: unknown): {
    card: 'generic'
    kind: 'read'
    title: string
    rawInput?: unknown
  }
}

export function createToolchainTools(): ReadOnlyToolDefinition[]
export function registerToolchainTools(ctx: unknown): Array<() => void>

export function collectRepro(options?: {
  out?: string
  plugin?: string | null
  profileDir?: string | null
  dshCli?: string | null
  logs?: string | null
  note?: string | null
}): { dir: string; files: string[] }

export function redact<T>(value: T): T
