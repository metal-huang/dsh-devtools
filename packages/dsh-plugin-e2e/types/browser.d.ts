// 类型：dsh-plugin-e2e/browser（= dsh-plugin-ui-actions 的转发）。
export declare function launchBrowser(opts?: {
  headless?: boolean
  channel?: string
  viewport?: { width: number; height: number }
}): Promise<{ browser: unknown; context: unknown; page: unknown }>
export declare function dismissOnboarding(page: unknown): Promise<void>
export declare function enableSetting(page: unknown, key: string, value: unknown): Promise<void>
export declare function mockPost(
  page: unknown,
  pattern: unknown,
  body: unknown,
  status?: number,
): Promise<void>
export declare function typeDraft(page: unknown, text: string): Promise<void>
export declare function clickAttr(page: unknown, attr: string): Promise<void>
export declare function click(
  page: unknown,
  selector: string,
  opts?: { settleMs?: number },
): Promise<void>
export declare function waitFor(page: unknown, selector: string, timeout?: number): Promise<void>
export declare function smoke(page: unknown, attr: string): Promise<boolean>
export declare function rects(page: unknown, prevSel: string, cardSel: string): Promise<unknown>
export declare function shot(page: unknown, filePath: string): Promise<string>
export declare function golden(
  page: unknown,
  name: string,
  opts?: Record<string, unknown>,
): Promise<unknown>
export declare function ariaSnapshot(
  page: unknown,
  name: string,
  opts?: Record<string, unknown>,
): Promise<unknown>
export declare function goldenAria(
  page: unknown,
  name: string,
  opts?: Record<string, unknown>,
): Promise<unknown>
