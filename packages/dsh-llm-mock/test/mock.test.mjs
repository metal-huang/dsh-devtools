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
