// 类型：dsh-plugin-e2e/instance（= dsh-isolated-env 的转发）。
export declare const DEFAULT_DSH_CLI: string
export declare const OWN_PREFIXES: string[]
export declare const TMP_HOME_PACKAGE: string
export declare function defaultSlots(): number
export declare function freePort(): Promise<number>
export declare function seedWorkspace(home: string): Promise<void>
export declare function mockPatch(baseURL: string): string
export declare function registerUserHome(home: string): Promise<void>
export declare function shouldRemoveHome(o: { ownHome?: boolean; keepHome?: boolean }): boolean
export type SlotRelease = {
  (): Promise<void>
  slotDir: string
  setHome(home: string): Promise<void>
}
export declare function acquireSlot(o?: {
  slots?: number
  timeoutMs?: number
  pollMs?: number
  home?: string | null
}): Promise<SlotRelease>
export declare function resetSlots(): Promise<{
  existed: boolean
  dir: string
  scanned: number
  reclaimed: number
  retained: number
}>
export declare function assertSafeHome(home: string): string
export declare function assertDeletableHome(dir: string): string
export type HomeCleanupResult = {
  removed: boolean
  skipped?: boolean
  dryRun?: boolean
  entries?: string[]
  error?: string
  reason?: string
}
export declare function safeRemoveHome(
  dir: string,
  o?: { reason?: string; dryRun?: boolean; allowLegacyUnowned?: boolean },
): Promise<HomeCleanupResult>
export declare function createTempHome(kind: string): Promise<string>
export declare function removeTempLink(linkPath: string, allowedRoot?: string): Promise<void>
export declare function isDryRunEnabled(): boolean
export declare function killChild(child: unknown): Promise<void>
export declare function killActiveInstances(o?: {
  keepHomes?: boolean
}): Promise<HomeCleanupResult[]>
export declare function sweep(o?: {
  prefixes?: string[]
  olderThanMs?: number
  dryRun?: boolean
  allowLegacyUnowned?: boolean
  protectedHomes?: string[]
}): Promise<{
  removed: string[]
  wouldRemove: string[]
  skipped: string[]
  skippedReasons: Record<string, string>
  freedBytes: number
  dryRun: boolean
}>
export declare function startInstance(opts: {
  plugin: string
  home?: string
  profileName?: string
  port?: number
  timeoutMs?: number
  extraPatch?: string
  dshCli?: string
  keepHome?: boolean
  /** 注入的 mock provider 的 baseURL（指向 dsh-llm-mock）；缺省回落到死端口，仅解锁输入框。 */
  mockBaseURL?: string
  /** 并发槽容量；0 = 不限。 */
  maxParallel?: number
  /** 等待并发槽的超时时间（毫秒）。 */
  slotTimeoutMs?: number
}): Promise<{
  url: string
  dshHome: string
  port: number
  stop: () => Promise<HomeCleanupResult>
  log: () => string
}>
