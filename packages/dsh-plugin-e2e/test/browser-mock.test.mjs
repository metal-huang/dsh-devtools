import test from 'node:test'
import assert from 'node:assert/strict'
import { startBrowserMock } from '../src/browser-mock.mjs'

const fakeMock = (overrides = {}) => ({
  url: 'http://127.0.0.1:4321/v1',
  port: 4321,
  requests: [],
  close: async () => {},
  ...overrides,
})

test('startBrowserMock：默认真启动并透传 config.mock 的 sequence/successText/toolName/toolArguments', async () => {
  const calls = []
  const start = async (opts) => {
    calls.push(opts)
    return fakeMock()
  }
  const r = await startBrowserMock(
    {
      mock: {
        sequence: ['tool_call'],
        successText: 'S',
        toolName: 't',
        toolArguments: '{"a":1}',
      },
    },
    start,
  )
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0], {
    port: 0,
    sequence: ['tool_call'],
    successText: 'S',
    toolName: 't',
    toolArguments: '{"a":1}',
  })
  assert.equal(r.mockBaseURL, 'http://127.0.0.1:4321/v1', 'mockBaseURL 应等于真实 mock.url')
  assert.equal(r.mock.url, r.mockBaseURL)
  await r.close()
})

test('startBrowserMock：无 config.mock 时默认也启动（port:0）', async () => {
  const calls = []
  const r = await startBrowserMock({}, async (opts) => {
    calls.push(opts)
    return fakeMock()
  })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].port, 0)
  assert.equal(r.mockBaseURL, 'http://127.0.0.1:4321/v1')
  await r.close()
})

test('startBrowserMock：mock:false 不启动、不返回 mockBaseURL', async () => {
  let called = false
  const r = await startBrowserMock({ mock: false }, async () => {
    called = true
    return fakeMock()
  })
  assert.equal(called, false, 'mock:false 时不得调用 start')
  assert.equal(r.mock, null)
  assert.equal(r.mockBaseURL, undefined)
  // close 是安全空操作
  await r.close()
})

test('startBrowserMock：close 幂等且吞掉底层 close 错误', async () => {
  let closed = 0
  const r = await startBrowserMock({}, async () =>
    fakeMock({
      close: async () => {
        closed += 1
        throw new Error('boom')
      },
    }),
  )
  await r.close()
  await r.close()
  assert.equal(closed, 1, 'close 只应生效一次（幂等）')
})

test('真实 dsh-llm-mock：url 可用、/v1/chat/completions 返回 successText 并记录请求、close 后不可达', async () => {
  const successText = 'E2E-真实回环-OK'
  const r = await startBrowserMock({ mock: { successText } })
  try {
    assert.match(r.mockBaseURL, /^http:\/\/127\.0\.0\.1:\d+\/v1$/, '应是真实可用的 mock url')
    assert.notEqual(r.mock.port, 9, '不应是死端口 9')
    const res = await fetch(r.mockBaseURL + '/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'mock/echo',
        stream: false,
        messages: [{ role: 'user', content: 'hi' }],
      }),
    })
    assert.equal(res.status, 200)
    const json = await res.json()
    assert.equal(json.choices[0].message.content, successText, '应返回配置的 successText')
    assert.equal(r.mock.requests.length, 1, 'mock 应记录一次请求')
    assert.equal(r.mock.requests[0].behavior, 'success')
  } finally {
    await r.close()
  }
  // close 之后端口不再可达（证明确实关掉了真服务，而非只拼字符串）
  await assert.rejects(
    fetch(r.mockBaseURL + '/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ stream: false, messages: [] }),
    }),
  )
})

test(
  '回归：先停消费者（断开 stall 的 SSE 连接）再 close mock 不会卡到 stallMs',
  { timeout: 15000 },
  async () => {
    // sequence=stall 时 mock 会一直挂住连接（默认 stallMs 600000）。若“先关 mock 再停消费者”，
    // server.close 会等这条活跃连接直到 stallMs，收尾卡死。这里演示正确顺序：先断消费者再 close。
    const r = await startBrowserMock({ mock: { sequence: ['stall'] } })
    const ac = new AbortController()
    const inFlight = fetch(r.mockBaseURL + '/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ stream: true, messages: [{ role: 'user', content: 'hi' }] }),
      signal: ac.signal,
    })
      .then((res) => res.text())
      .catch(() => {})
    // 等这条 stall 连接抵达 mock（requests 记录出现）
    for (let i = 0; i < 100 && r.mock.requests.length === 0; i++) {
      await new Promise((x) => setTimeout(x, 20))
    }
    assert.equal(r.mock.requests.length, 1, '应已建立一条 stall 的 SSE 连接')
    assert.equal(r.mock.requests[0].behavior, 'stall')

    // 模拟“先停消费者”：中断客户端到 mock 的连接（dsh 被杀时其 SSE 连接也会随之断开）
    ac.abort()
    await inFlight

    // 再关 mock：应很快完成，而不是等到 stallMs
    const t0 = Date.now()
    await r.close()
    const elapsed = Date.now() - t0
    assert.ok(elapsed < 2000, `close 应在 2s 内完成（先停消费者再关），实际 ${elapsed}ms`)
  },
)

test(
  '回归：活跃 stall SSE 未断开时直接 close mock 也会主动终止连接并在 2s 内完成',
  { timeout: 15000 },
  async () => {
    // keep-on-failure 分支不停实例，可能出现“活跃 SSE 仍在”就直接 close mock。
    // close 必须在 server.close 后主动 closeAllConnections，否则会等 stallMs 卡死。
    const r = await startBrowserMock({ mock: { sequence: ['stall'] } })
    let settled = false
    const inFlight = fetch(r.mockBaseURL + '/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ stream: true, messages: [{ role: 'user', content: 'hi' }] }),
    })
      .then((res) => res.text())
      .then(() => {
        settled = true
      })
      .catch(() => {
        settled = true
      })
    // 等这条 stall 连接抵达 mock（requests 记录出现），不 abort 客户端
    for (let i = 0; i < 100 && r.mock.requests.length === 0; i++) {
      await new Promise((x) => setTimeout(x, 20))
    }
    assert.equal(r.mock.requests.length, 1, '应已建立一条活跃 stall 的 SSE 连接')
    assert.equal(r.mock.requests[0].behavior, 'stall')

    const t0 = Date.now()
    await r.close()
    const elapsed = Date.now() - t0
    assert.ok(elapsed < 2000, `不 abort 客户端时 close 也应 2s 内完成，实际 ${elapsed}ms`)

    await inFlight
    assert.equal(settled, true, '服务端主动终止连接后，客户端的 fetch 应收尾')
  },
)
