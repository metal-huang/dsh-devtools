// 类型：dsh-plugin-e2e/instance（= dsh-isolated-env 的转发）。
export declare const DEFAULT_DSH_CLI: string
export declare const OWN_PREFIXES: string[]
export declare function defaultSlots(): number
export declare function freePort(): Promise<number>
export declare function seedWorkspace(home: string): Promise<void>
export declare function mockPatch(baseURL: string): string
export declare function registerUserHome(home: string): Promise<void>
export declare function shouldRemoveHome(o: { ownHome?: boolean; keepHome?: boolean }): boolean
export declare function acquireSlot(o: {
  slots?: number
  home?: string | null
}): Promise<() => Promise<void>>
export declare function killChild(child: unknown): Promise<void>
export declare function killActiveInstances(o?: { keepHomes?: boolean }): Promise<void>
export declare function sweep(o?: {
  prefixes?: string[]
  olderThanMs?: number
  dryRun?: boolean
}): Promise<{
  removed: string[]
  skipped: string[]
  skippedReasons: Record<string, string>
  freedBytes: number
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
}): Promise<{
  url: string
  dshHome: string
  port: number
  stop: () => Promise<void>
  log: () => string
}>
