import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer, Server } from 'node:http'
import {
  FETCH_BAD_PORTS,
  assertFetchAllowedPort,
  isFetchBadPort,
  startMockServer,
} from '../src/index.mjs'

test('mock server: models + chat completion 可响应', async () => {
  const s = await startMockServer({
    port: 0,
    sequence: ['success'],
    successText: 'hello-mock',
    chunkDelayMs: 0,
  })
  try {
    const models = await fetch(s.url + '/v1/models')
    assert.equal(models.status, 200)
    const r = await fetch(s.url + '/v1/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'x', messages: [{ role: 'user', content: 'hi' }] }),
    })
    assert.equal(r.status, 200)
    const text = await r.text()
    assert.ok(text.length > 0)
  } finally {
    await s.close()
  }
})

test('port:0 连续 4 次启动 → /v1/models 200 → close（WSL2 virtioproxy 兼容回归）', async () => {
  const ports = []
  for (let i = 0; i < 4; i += 1) {
    const s = await startMockServer({ port: 0, sequence: ['success'], chunkDelayMs: 0 })
    try {
      assert.ok(Number.isInteger(s.port) && s.port > 0, 'port:0 应解析出真实端口')
      ports.push(s.port)
      // s.url 已含 /v1，这里即 GET /v1/models
      const r = await fetch(s.url + '/models')
      assert.equal(r.status, 200, `第 ${i + 1} 次 port:0 启动后 /v1/models 应 200`)
      const json = await r.json()
      assert.equal(json.object, 'list')
    } finally {
      await s.close()
    }
  }
  assert.equal(ports.length, 4, '应连续成功启动 4 次')
  assert.ok(
    ports.every((p) => p > 0),
    '每次都应拿到真实可用端口',
  )
})

test('port:0 probe 释放后竞争者先占口时会重新 probe 并监听成功', async (t) => {
  const originalListen = Server.prototype.listen
  let competitor
  let injected = false

  // 在真实 server 第一次 listen 前，让竞争者确定性占用 probe 刚释放的端口。
  // 后续 listen 不再拦截，验证实现会重新 probe，而不是碰巧换到了别的端口。
  t.mock.method(Server.prototype, 'listen', function (port, host, callback) {
    if (!injected && port !== 0) {
      injected = true
      competitor = createServer()
      originalListen.call(competitor, port, host, () => {
        originalListen.call(this, port, host, callback)
      })
      return this
    }
    return originalListen.call(this, port, host, callback)
  })

  let mock
  try {
    mock = await startMockServer({ port: 0 })
    assert.equal(injected, true, '测试必须真的制造一次 probe 后的端口竞争')
    assert.ok(competitor.listening, '竞争者必须已经占用第一次 probe 选中的端口')
    assert.notEqual(mock.port, competitor.address().port, '重试必须改用新的空闲端口')
    const response = await fetch(mock.url + '/models')
    assert.equal(response.status, 200)
  } finally {
    await mock?.close()
    if (competitor?.listening) await new Promise((resolve) => competitor.close(resolve))
  }
})

test('port:0 连续 5 次真实监听冲突后明确报错，且不遗留监听中的 server', async (t) => {
  const originalListen = Server.prototype.listen
  const competitors = []
  const attemptedServers = new Set()

  t.mock.method(Server.prototype, 'listen', function (port, host, callback) {
    if (port !== 0) {
      attemptedServers.add(this)
      const competitor = createServer()
      competitors.push(competitor)
      originalListen.call(competitor, port, host, () => {
        originalListen.call(this, port, host, callback)
      })
      return this
    }
    return originalListen.call(this, port, host, callback)
  })

  try {
    await assert.rejects(startMockServer({ port: 0 }), (err) => {
      assert.match(err.message, /连续 5 次.*EADDRINUSE/)
      assert.equal(err.cause?.code, 'EADDRINUSE')
      return true
    })
    assert.equal(competitors.length, 5, '真实 listen 必须恰好尝试 5 次')
    assert.ok(
      [...attemptedServers].every((server) => !server.listening),
      '失败后真实 server 不得仍处于监听状态',
    )
  } finally {
    await Promise.all(
      competitors
        .filter((server) => server.listening)
        .map((server) => new Promise((resolve) => server.close(resolve))),
    )
  }
})

test('Fetch bad-port 单源包含 6566，冻结列表且显式校验带端口和原因', () => {
  assert.equal(Object.isFrozen(FETCH_BAD_PORTS), true)
  assert.equal(isFetchBadPort(6566), true)
  assert.equal(isFetchBadPort(10080), true)
  assert.equal(isFetchBadPort(8123), false)
  assert.throws(
    () => assertFetchAllowedPort(6566),
    (err) => {
      assert.equal(err.code, 'ERR_FETCH_BAD_PORT')
      assert.match(err.message, /6566/)
      assert.match(err.message, /Fetch API bad port.*拒绝请求/)
      return true
    },
  )
})

test('显式 port:6566 在创建并监听 server 前拒绝', async (t) => {
  t.mock.method(Server.prototype, 'listen', function () {
    throw new Error('bad port 不应进入 listen')
  })

  await assert.rejects(startMockServer({ port: 6566 }), (err) => {
    assert.equal(err.code, 'ERR_FETCH_BAD_PORT')
    assert.match(err.message, /6566/)
    assert.match(err.message, /Fetch API bad port/)
    return true
  })
})

test('port:0 首次 probe 强制返回 6566 时会丢弃并重试，最终 GET 200', async (t) => {
  const originalListen = Server.prototype.listen
  let forcedBadPort = false

  t.mock.method(Server.prototype, 'listen', function (port, host, callback) {
    if (port === 0 && !forcedBadPort) {
      forcedBadPort = true
      return originalListen.call(this, port, host, () => {
        // 只篡改第一次临时 probe 的 address 结果；probe 本身仍真实 listen/close。
        t.mock.method(this, 'address', () => ({ address: host, family: 'IPv4', port: 6566 }))
        callback?.()
      })
    }
    return originalListen.call(this, port, host, callback)
  })

  let mock
  try {
    mock = await startMockServer({ port: 0 })
    assert.equal(forcedBadPort, true, '测试必须真的让首次 probe 返回 6566')
    assert.notEqual(mock.port, 6566)
    assert.equal(isFetchBadPort(mock.port), false)
    const response = await fetch(mock.url + '/models')
    assert.equal(response.status, 200)
  } finally {
    await mock?.close()
  }
})
