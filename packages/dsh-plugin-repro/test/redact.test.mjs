import test from 'node:test'
import assert from 'node:assert/strict'
import { redact } from '../src/index.mjs'

test('sk-proj / sk-ant 带连字符的 key 必须脱敏', () => {
  assert.equal(redact('sk-proj-AbCdEf123456789XyZ'), 'sk-***')
  assert.equal(redact('sk-ant-api03-QwErTy987654321ZxC'), 'sk-***')
  assert.equal(redact('sk-ant-XYZ'), 'sk-***')
})

test('URL ?token= 脱敏', () => {
  assert.equal(redact('http://127.0.0.1:4386/?token=abcdef1234567890xyz'), 'http://127.0.0.1:4386/?token=***')
})

test('URL 内嵌口令脱敏', () => {
  assert.equal(redact('redis://:Red1sPass413@10.0.0.1:6379'), 'redis://:***@10.0.0.1:6379')
  assert.equal(redact('postgres://user:s3cr3tpass@db:5432/x'), 'postgres://user:***@db:5432/x')
})

test('Authorization Basic/Bearer 脱敏', () => {
  assert.equal(redact('Authorization: Basic dXNlcjpwYXNz'), 'Authorization: Basic ***')
  assert.equal(redact('Authorization: Bearer abc.def.ghi123'), 'Authorization: Bearer ***')
})

test('密钥键名整值脱敏（含 openaiKey）', () => {
  assert.deepEqual(redact({ openaiKey: 'whatever-value', secret: 'x', password: 'y' }), { openaiKey: '***', secret: '***', password: '***' })
})

test('计数类键名不被误脱敏', () => {
  assert.deepEqual(redact({ tokens: 1234, maxTokens: 4096, prompt_tokens: 100, tokenCount: 88 }), { tokens: 1234, maxTokens: 4096, prompt_tokens: 100, tokenCount: 88 })
})
