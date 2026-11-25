import test from 'node:test'
import assert from 'node:assert/strict'
import zlib from 'node:zlib'
import { decodeZstdFrames, hasTurnEnd, hasAssistant, containsText } from '../src/index.mjs'

const MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])

test('多帧拼接：按帧结构解码全部帧', () => {
  const cat = Buffer.concat([zlib.zstdCompressSync(Buffer.from('{"a":1}\n')), zlib.zstdCompressSync(Buffer.from('{"b":2}\n'))])
  const frames = decodeZstdFrames(cat)
  assert.equal(frames.length, 2)
  assert.equal(Buffer.concat(frames).toString(), '{"a":1}\n{"b":2}\n')
})

test('负载内嵌魔数不被当帧头（P0）', () => {
  const payload = Buffer.concat([Buffer.from('AAAA'), MAGIC, Buffer.from('BBBB')])
  const frames = decodeZstdFrames(zlib.zstdCompressSync(payload))
  assert.equal(frames.length, 1)
  assert.deepEqual(Buffer.concat(frames), payload)
})

test('非 zstd 抛错（P1）', () => {
  assert.throws(() => decodeZstdFrames(Buffer.from('hello world')), /不是 zstd/)
})

test('turnEnd 只认结构化 type（不被用户文本假通过，P0）', () => {
  assert.equal(hasTurnEnd([{ type: 'user/message', data: { text: 'turn/end assistant' } }]), false)
  assert.equal(hasTurnEnd([{ type: 'turn/end' }]), true)
})

test('assistant 只认 type/role（不被 user 文本假通过，P0）', () => {
  assert.equal(hasAssistant([{ role: 'user', content: 'assistant' }]), false)
  assert.equal(hasAssistant([{ type: 'assistant/message' }]), true)
  assert.equal(hasAssistant([{ data: { role: 'assistant' } }]), true)
  assert.equal(hasAssistant([{ role: 'assistant' }]), true)
})

test('containsText 用原文（引号/反斜杠不漏，P1）', () => {
  const ev = [{ type: 'x', data: { text: 'a"b and a\\b' } }]
  assert.equal(containsText(ev, 'a"b'), true)
  assert.equal(containsText(ev, 'a\\b'), true)
})
