import test from 'node:test'
import assert from 'node:assert/strict'
import net from 'node:net'
import { isFetchBadPort } from 'dsh-llm-mock'
import { freePort, startInstance } from '../src/index.mjs'

test('freePort 首次强制返回 6566 时会关闭该 probe 并重试', async (t) => {
  const originalListen = net.Server.prototype.listen
  let probeCount = 0

  t.mock.method(net.Server.prototype, 'listen', function (port, host, callback) {
    if (port !== 0) return originalListen.call(this, port, host, callback)
    probeCount += 1
    const currentProbe = probeCount
    return originalListen.call(this, port, host, () => {
      if (currentProbe === 1) {
        // 只强制第一次 probe 的读取结果；socket 仍真实 listen，并由 freePort 真实 close。
        t.mock.method(this, 'address', () => ({ address: host, family: 'IPv4', port: 6566 }))
      }
      callback?.()
    })
  })

  try {
    const port = await freePort()
    assert.ok(probeCount >= 2, '第一次取得 6566 后必须至少再 probe 一次')
    assert.notEqual(port, 6566)
    assert.equal(isFetchBadPort(port), false)
  } finally {
    t.mock.restoreAll()
  }
})

test('startInstance({ port: 6566 }) 无 DSH 时也先报 bad port', async () => {
  await assert.rejects(startInstance({ port: 6566 }), (err) => {
    assert.equal(err.code, 'ERR_FETCH_BAD_PORT')
    assert.match(err.message, /6566/)
    assert.match(err.message, /Fetch API bad port.*拒绝请求/)
    return true
  })
})
