// browser lane 的 mock 生命周期：默认真正启动自带 dsh-llm-mock，并把它的 url 注入隔离实例；
// config.mock === false 时不起 mock（沿用死端口，只解锁输入框的旧行为）。
// start 可注入，便于单测验证参数透传 / mock:false / close 语义而不打真网络。
import { startMockServer } from 'dsh-llm-mock'

/**
 * 为 browser lane 准备 mock。
 * @param {object} config e2e.config 对象（读其 mock 字段）
 * @param {(opts: object) => Promise<{url: string, port: number, requests: any[], close: () => Promise<void>}>} start
 * @returns {Promise<{mock: object|null, mockBaseURL: string|undefined, close: () => Promise<void>}>}
 */
export async function startBrowserMock(config = {}, start = startMockServer) {
  if (config.mock === false) {
    // 明确关闭：不启动 mock、不传 mockBaseURL，让 startInstance 回落到死端口（仅解锁输入框）。
    return { mock: null, mockBaseURL: undefined, close: async () => {} }
  }
  const m = config.mock || {}
  const mock = await start({
    port: 0,
    sequence: m.sequence,
    successText: m.successText,
    toolName: m.toolName,
    toolArguments: m.toolArguments,
  })
  let closed = false
  const close = async () => {
    if (closed) return
    closed = true
    await mock.close().catch(() => {})
  }
  return { mock, mockBaseURL: mock.url, close }
}
