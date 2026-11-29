#!/usr/bin/env node
// 自带、自包含、OpenAI 兼容的脚本化 mock LLM server。
// 目的：行为层 E2E 用它当模型，**不依赖 DSH 源码里的官方 mock**（官方 mock 不在 npm 闭包）。
// 支持按序列切换行为：success（正常流式回复）/ stall（挂住，制造"在飞 step"）/ tool_call（发工具调用）。
import { createServer } from 'node:http'
import { pathToFileURL } from 'node:url'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const PORT_ZERO_MAX_ATTEMPTS = 5

// Fetch 规范定义的 bad port 单源；isolated-env 也复用这里的判断，避免两边名单漂移。
// 只导出冻结数组和判断函数，内部 Set 不暴露给调用方修改。
export const FETCH_BAD_PORTS = Object.freeze([
  1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95, 101, 102,
  103, 104, 109, 110, 111, 113, 115, 117, 119, 123, 135, 137, 139, 143, 161, 179, 389, 427, 465,
  512, 513, 514, 515, 526, 530, 531, 532, 540, 548, 554, 556, 563, 587, 601, 636, 989, 990, 993,
  995, 1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668,
  6669, 6679, 6697, 10080,
])
const FETCH_BAD_PORT_SET = new Set(FETCH_BAD_PORTS)

export function isFetchBadPort(port) {
  return FETCH_BAD_PORT_SET.has(Number(port))
}

/** 显式端口在创建 server / home / slot / 子进程之前调用，错误同时带端口与 Fetch 拒绝原因。 */
export function assertFetchAllowedPort(port) {
  if (!isFetchBadPort(port)) return
  const err = new Error(`端口 ${port} 是 Fetch API bad port，浏览器会拒绝请求；请选择其它非 0 端口`)
  err.code = 'ERR_FETCH_BAD_PORT'
  throw err
}

/**
 * @param {{port?:number,host?:string,sequence?:string[],repeatLast?:boolean,successText?:string,chunkSize?:number,chunkDelayMs?:number,toolName?:string,toolArguments?:string,stallMs?:number}} opts
 * @returns {Promise<{port:number,url:string,requests:any[],close:()=>Promise<void>}>}
 */
export async function startMockServer(opts = {}) {
  const host = opts.host ?? '127.0.0.1'
  const port = opts.port ?? Number(process.env.MOCK_PORT ?? 8123)
  assertFetchAllowedPort(port)
  const sequence =
    opts.sequence ?? (process.env.MOCK_SEQUENCE ?? 'success').split(',').filter(Boolean)
  const successText = opts.successText ?? process.env.MOCK_SUCCESS_TEXT ?? '已按指令完成。'
  const chunkSize = Math.max(1, opts.chunkSize ?? Number(process.env.MOCK_CHUNK_SIZE ?? 1))
  const chunkDelayMs = opts.chunkDelayMs ?? Number(process.env.MOCK_CHUNK_DELAY_MS ?? 0)
  const toolName = opts.toolName ?? process.env.MOCK_TOOL_NAME
  const toolArguments = opts.toolArguments ?? process.env.MOCK_TOOL_ARGS
  const stallMs = opts.stallMs ?? Number(process.env.MOCK_STALL_MS ?? 600000)
  const requests = []
  let index = 0
  const pick = () => {
    const i = Math.min(index, sequence.length - 1)
    index += 1
    return sequence[i] ?? 'success'
  }

  const server = createServer(async (req, res) => {
    let url
    try {
      url = new URL(req.url, `http://${host}:${port}`)
    } catch {
      res.writeHead(400)
      res.end('bad url')
      return
    }
    if (req.method === 'GET' && /\/models$/.test(url.pathname)) {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(
        JSON.stringify({
          object: 'list',
          data: [{ id: 'mock/echo', object: 'model', owned_by: 'mock' }],
        }),
      )
      return
    }
    if (req.method === 'POST' && /\/chat\/completions$/.test(url.pathname)) {
      let raw = ''
      for await (const c of req) raw += c
      let body = {}
      try {
        body = JSON.parse(raw)
      } catch {}
      const behavior = pick()
      const model = body?.model ?? 'mock/echo'
      const id = 'chatcmpl-mock-' + Date.now()
      requests.push({ behavior, model })
      const stream = body?.stream !== false
      const text = successText

      if (!stream) {
        const message =
          behavior === 'tool_call'
            ? {
                role: 'assistant',
                content: null,
                tool_calls: makeToolCalls(toolName, toolArguments),
              }
            : { role: 'assistant', content: text }
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            id,
            object: 'chat.completion',
            model,
            choices: [
              {
                index: 0,
                message,
                finish_reason: behavior === 'tool_call' ? 'tool_calls' : 'stop',
              },
            ],
            usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
          }),
        )
        return
      }

      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
      })
      const send = (o) => res.write('data: ' + JSON.stringify(o) + '\n\n')
      const chunk = (delta, finish = null) => ({
        id,
        object: 'chat.completion.chunk',
        model,
        choices: [{ index: 0, delta, finish_reason: finish }],
      })

      send(chunk({ role: 'assistant' }))

      if (behavior === 'stall') {
        const t = setTimeout(() => {
          try {
            res.end()
          } catch {}
        }, stallMs)
        t.unref?.()
        req.on('close', () => clearTimeout(t))
        return
      }
      if (behavior === 'tool_call') {
        send(chunk({ tool_calls: makeToolCallDeltas(toolName, toolArguments) }))
        send(chunk({}, 'tool_calls'))
        res.write('data: [DONE]\n\n')
        res.end()
        return
      }
      // success：逐块流式
      for (let i = 0; i < text.length; i += chunkSize) {
        send(chunk({ content: text.slice(i, i + chunkSize) }))
        if (chunkDelayMs > 0) await sleep(chunkDelayMs)
      }
      send(chunk({}, 'stop'))
      res.write('data: [DONE]\n\n')
      res.end()
      return
    }
    res.writeHead(404, { 'content-type': 'text/plain' })
    res.end('not found')
  })

  // WSL2(virtioproxy) 下用 port:0 让真实 server 自己 listen(0) 常出现“listen 成功但 fetch/裸 TCP
  // ECONNREFUSED”；固定端口则正常。兼容做法：先起一个临时 probe server listen(0) 取到端口并关闭，
  // 再让真实 server 显式 listen 该端口。若竞争者在 probe 关闭后先占口，仅 port:0 重新 probe 重试。
  await listenWithPortZeroRetry(server, port, host)
  const actualPort = server.address().port
  return {
    port: actualPort,
    url: `http://${host}:${actualPort}/v1`,
    requests,
    // 关闭时先停止接收新连接，再主动终止所有活跃连接（含 SSE/stall 挂住的），
    // 否则 server.close 会一直等到活跃连接自行结束（stall 默认 600000ms），导致收尾卡住。
    // Node >= 18.2 提供 closeAllConnections；本包 engines 要求 >= 22.15。
    close: () =>
      new Promise((r) => {
        server.close(() => r())
        server.closeAllConnections?.()
      }),
  }
}

/**
 * port:0 最多尝试 5 次；只有真实 listen 的 EADDRINUSE 会重新 probe。
 * 固定端口不吞错、不重试。最终失败前关闭可能已部分初始化的真实 server。
 */
async function listenWithPortZeroRetry(server, port, host) {
  const maxAttempts = port === 0 ? PORT_ZERO_MAX_ATTEMPTS : 1
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    let listenPort
    try {
      listenPort = port === 0 ? await probeFreePort(host) : port
    } catch (err) {
      await closePartiallyStartedServer(server)
      throw err
    }

    try {
      await listen(server, listenPort, host)
      return
    } catch (err) {
      const retryable = port === 0 && err?.code === 'EADDRINUSE'
      if (retryable && attempt < maxAttempts) continue

      await closePartiallyStartedServer(server)
      if (retryable) {
        throw new Error(
          `port:0 连续 ${maxAttempts} 次在真实 listen 时遇到 EADDRINUSE；请重试或检查端口占用`,
          { cause: err },
        )
      }
      throw err
    }
  }
}

/** 单次 listen 必须清掉临时事件监听器，避免重试累积。 */
function listen(server, port, host) {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      server.off('error', onError)
      server.off('listening', onListening)
    }
    const onError = (err) => {
      cleanup()
      reject(err)
    }
    const onListening = () => {
      cleanup()
      resolve()
    }
    server.once('error', onError)
    server.once('listening', onListening)
    try {
      server.listen(port, host)
    } catch (err) {
      cleanup()
      reject(err)
    }
  })
}

/** EADDRINUSE 时 server 通常尚未 listening；其它部分初始化场景则确保关闭连接与句柄。 */
async function closePartiallyStartedServer(server) {
  if (!server.listening) return
  await new Promise((resolve) => {
    server.close(() => resolve())
    server.closeAllConnections?.()
  })
}

/**
 * 临时 probe：在 host 上 listen(0) 取一个系统分配的端口，然后关闭 probe。
 * 用于规避 WSL2 virtioproxy 下“真实 server 自己 listen(0)”后连接被拒的问题。
 * 若系统分到 Fetch bad port，丢弃后重新 probe；最多 5 次，避免返回 listen 成功但 fetch 失败的端口。
 * 单次 probe 的启动错误或关闭错误都会 reject，不静默吞掉。
 * @param {string} host 监听地址
 * @returns {Promise<number>}
 */
async function probeFreePort(host) {
  let lastBadPort
  for (let attempt = 1; attempt <= PORT_ZERO_MAX_ATTEMPTS; attempt += 1) {
    const picked = await probeFreePortOnce(host)
    if (!isFetchBadPort(picked)) return picked
    lastBadPort = picked
  }
  throw new Error(
    `port:0 probe 连续 ${PORT_ZERO_MAX_ATTEMPTS} 次取得 Fetch bad port（最后为 ${lastBadPort}）；请重试`,
  )
}

function probeFreePortOnce(host) {
  return new Promise((resolve, reject) => {
    const probe = createServer()
    let settled = false
    const fail = (err) => {
      if (settled) return
      settled = true
      try {
        probe.close()
      } catch {}
      reject(err)
    }
    probe.once('error', fail)
    probe.listen(0, host, () => {
      const addr = probe.address()
      const picked = typeof addr === 'object' && addr ? addr.port : null
      probe.close((err) => {
        if (settled) return
        settled = true
        if (err) reject(err)
        else if (!picked) reject(new Error('probe 未能取得端口'))
        else resolve(picked)
      })
    })
  })
}

function makeToolCalls(name, args) {
  return [
    {
      id: 'call_mock_1',
      type: 'function',
      function: { name: name ?? 'mock_tool', arguments: args ?? '{}' },
    },
  ]
}
function makeToolCallDeltas(name, args) {
  return [
    {
      index: 0,
      id: 'call_mock_1',
      type: 'function',
      function: { name: name ?? 'mock_tool', arguments: args ?? '{}' },
    },
  ]
}

// 直接执行：读 env 起服务并打印 ready JSON（供脚本/CI 用）。
if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // --help/-h：只打印用法退出，不起服务（否则 bin 冒烟测试会占住端口）。
  if (process.argv.includes('--help') || process.argv.includes('-h')) {
    console.log(`dsh-llm-mock：自包含、OpenAI 兼容的脚本化 mock LLM server
用法:
  dsh-llm-mock            启动服务，打印 {"t":"ready","url":...,"port":...}
  dsh-llm-mock --help     显示本帮助
环境变量:
  MOCK_PORT   监听端口（默认 8123，0 = 随机）
  MOCK_HOST   监听地址（默认 127.0.0.1）
序列: success / stall / tool_call（由 startMockServer 的 sequence 参数控制）`)
    process.exit(0)
  }
  try {
    const s = await startMockServer()
    console.log(JSON.stringify({ t: 'ready', url: s.url, port: s.port }))
  } catch (e) {
    if (e?.code === 'EADDRINUSE') {
      console.error(`端口被占用（多半是上次 mock 还活着且序列已消费）。换 MOCK_PORT 或先杀掉旧的。`)
    } else {
      console.error(String(e?.stack ?? e))
    }
    process.exit(1)
  }
}
