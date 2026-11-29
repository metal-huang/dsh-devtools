// dsh-plugin-e2e 公共类型（spec 的 ctx / helpers / config）。

export type Lane = 'browser' | 'http' | 'stdio' | 'desktop'

export interface E2EConfig {
  /** 目标插件目录（含 package.json 的 dsh.bundle；指向构建产物目录）。 */
  plugin: string
  spec?: string
  out?: string
  lane?: Lane
  /** Playwright 浏览器通道：`'chromium'`（默认，用 install-browser 装的 Playwright 自带 Chromium）| `'msedge'`（系统 Edge）。 */
  channel?: string
  headless?: boolean
  /** 复用预热好的隔离 home；也可用环境变量 DSH_E2E_HOME。 */
  home?: string
  keepHome?: boolean
  keepOnFailure?: boolean
  extraPatch?: string
  /** dsh CLI 路径；默认取 DSH_CLI，否则 PATH 的 dsh/dsh.cmd。 */
  dshCli?: string
  /** desktop 通道：打包版 DSH 可执行文件路径（或环境变量 DSH_DESKTOP_EXE）。 */
  desktopExe?: string
  /** desktop 通道附加启动参数。 */
  desktopArgs?: string[]
  /** desktop 通道使用的 profile 名（默认 desktop）。 */
  profile?: string
  bootWaitMs?: number
  dismissOnboarding?: boolean
  /** trace 录制策略，默认 'on-failure'。 */
  trace?: 'on-failure' | 'always' | 'off'
  /** 出现 pageerror / console.error 时是否判失败。 */
  failOnPageError?: boolean
  /**
   * 脚本化 mock 模型配置。browser lane 默认真起自带 dsh-llm-mock（port 0）并注入实例；
   * http/stdio 通道也用它。设为 `false` 时 browser lane 不启动 mock（沿用死端口，仅解锁输入框）。
   */
  mock?:
    | {
        sequence?: string[]
        successText?: string
        toolName?: string
        toolArguments?: string
      }
    | false
}

export interface RectInfo {
  found: boolean
  preview?: { left: number; top: number; bottom: number; width: number }
  card?: { left: number; top: number; width: number }
  leftDiff?: number
  widthDiff?: number
  gapAboveCard?: number
}

export interface GoldenResult {
  status: 'created' | 'match' | 'diff'
  file: string
  /** 有差异时的像素统计（容忍度内 match 也会给）。 */
  diffPixels?: number
  diffRatio?: number
  /** diff 时另存的差异图。 */
  diffFile?: string
  /** diff 原因（如尺寸不同）。 */
  reason?: string
}

/** browser 通道 h 助手。 */
export interface BrowserHelpers {
  enableSetting(page: unknown, key: string, value: string | number | boolean): Promise<void>
  mockPost(page: unknown, pattern: string, body: unknown, status?: number): Promise<void>
  typeDraft(page: unknown, text: string): Promise<void>
  clickAttr(page: unknown, attr: string): Promise<void>
  click(selector: string, opts?: { settleMs?: number }): Promise<void>
  waitFor(selector: string, timeout?: number): Promise<void>
  smoke(attr: string): Promise<boolean>
  rects(page: unknown, prevSel: string, cardSel: string): Promise<RectInfo>
  shot(name: string): Promise<string | undefined>
  golden(name: string, opts?: { sel?: string }): Promise<GoldenResult>
  aria(
    name: string,
    opts?: { sel?: string; maxDiffLines?: number },
  ): Promise<{
    status: 'created' | 'updated' | 'match' | 'diff'
    file: string
    diffLines?: number
    diffFile?: string
  }>
  dismissOnboarding(): Promise<void>
}

export interface HttpResponse {
  status: number
  json: any
}
export interface HttpHelpers {
  post(path: string, body: unknown, init?: RequestInit): Promise<HttpResponse>
  get(path: string): Promise<HttpResponse>
}

export interface StdioHelpers {
  prompt(
    text: string,
    opts?: { sessionId?: string; timeoutMs?: number },
  ): Promise<{
    sessionId: string
    turnEnd: boolean
    events: any[]
    mockRequests: number
    messageId?: string
  }>
  readLog(sessionId: string): Promise<{
    dir: string
    files: string[]
    text: string
  }>
}

export interface BrowserSpecContext {
  page: any
  h: BrowserHelpers
  expect: typeof expect
  expectClose: typeof expectClose
  emit: (phase: string, status: string, detail?: any) => void
  instance: any
  /** 默认真实启动的 dsh-llm-mock；config.mock === false 时为 null。 */
  mock: BrowserMock | null
}

export interface BrowserMock {
  url: string
  port: number
  requests: any[]
  close: () => Promise<void>
}
export interface HttpSpecContext {
  instance: any
  mock: any
  h: HttpHelpers
  expect: typeof expect
  expectClose: typeof expectClose
  emit: (phase: string, status: string, detail?: any) => void
}
export interface StdioSpecContext {
  h: StdioHelpers
  expect: typeof expect
  expectClose: typeof expectClose
  emit: (phase: string, status: string, detail?: any) => void
  instance: { home: string; url: string }
}

export function startInstance(opts: any): Promise<{
  url: string
  dshHome: string
  port: number
  stop: () => Promise<void>
  log: () => string
}>
export function freePort(): Promise<number>
export function seedWorkspace(home: string): Promise<void>
export function mockPatch(baseURL: string): string
export const DEFAULT_DSH_CLI: string

export function defineSpec<T>(fn: T): T
export function expect(cond: any, msg?: string): void
export function expectClose(actual: number, expected: number, tol: number, msg?: string): void

// 根入口也 re-export 了全部浏览器动作（与 ./browser 同一套）。
export * from './browser'
