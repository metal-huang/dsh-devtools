// 零构建客户端校验器：检查包根 client.js 的语法、体积预算（<= 20 KiB gzipped）与 DSH 0.3 边界约束。
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { gzipSync } from 'node:zlib'

const MAX_GZIP_BYTES = 20 * 1024
const clientUrl = new URL('./client.js', import.meta.url)
const code = readFileSync(clientUrl, 'utf8')

// 1. Parse-check syntax in V8 without executing browser globals.
new vm.Script(code, { filename: 'client.js' })

// 2. Enforce official UI boundary rules.
if (/dsh-client-ui-primitives/.test(code)) {
  throw new Error('client.js must not reference dsh-client-ui-primitives')
}
if (!/--dsw-alias-/.test(code)) {
  throw new Error('client.js must use official --dsw-alias-* theme tokens')
}

// 3. Enforce <= 20 KiB gzipped budget.
const gzBytes = gzipSync(Buffer.from(code, 'utf8')).length
if (gzBytes > MAX_GZIP_BYTES) {
  throw new Error(`client.js gzip size ${gzBytes}B exceeded ${MAX_GZIP_BYTES}B budget`)
}

console.log(`verified packages/dsh-plugin-toolchain/client.js (${gzBytes}B gzipped)`)
