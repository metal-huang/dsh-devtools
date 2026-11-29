import test from 'node:test'
import assert from 'node:assert/strict'
import { startMockServer } from '../src/index.mjs'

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
