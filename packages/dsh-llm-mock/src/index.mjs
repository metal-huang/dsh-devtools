#!/usr/bin/env node
// 自带、自包含、OpenAI 兼容的脚本化 mock LLM server。
// 目的：行为层 E2E 用它当模型，**不依赖 DSH 源码里的官方 mock**（官方 mock 不在 npm 闭包）。
// 支持按序列切换行为：success（正常流式回复）/ stall（挂住，制造"在飞 step"）/ tool_call（发工具调用）。
import { createServer } from 'node:http'
import { pathToFileURL } from 'node:url'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * @param {{port?:number,host?:string,sequence?:string[],repeatLast?:boolean,successText?:string,chunkSize?:number,chunkDelayMs?:number,toolName?:string,toolArguments?:string,stallMs?:number}} opts
 * @returns {Promise<{port:number,url:string,requests:any[],close:()=>Promise<void>}>}
 */
export async function startMockServer(opts = {}) {
  const host = opts.host ?? '127.0.0.1'
  const port = opts.port ?? Number(process.env.MOCK_PORT ?? 8123)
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
  // 再让真实 server 显式 listen 该端口（非 0 端口保持原路径）。
  const listenPort = port === 0 ? await probeFreePort(host) : port
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(listenPort, host, resolve)
  })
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
 * 临时 probe：在 host 上 listen(0) 取一个系统分配的端口，然后关闭 probe 并返回该端口。
 * 用于规避 WSL2 virtioproxy 下“真实 server 自己 listen(0)”后连接被拒的问题。
 * probe 启动错误或关闭错误都会 reject，不静默吞掉。
 * @param {string} host 监听地址
 * @returns {Promise<number>}
 */
function probeFreePort(host) {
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
