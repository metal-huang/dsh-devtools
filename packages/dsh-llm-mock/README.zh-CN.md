# dsh-llm-mock

[English](./README.md) | 简体中文

一个自带、**OpenAI 兼容、可脚本化**的 mock LLM 服务，用于 DSH 插件的开发、测试与 CI。不依赖 DSH 源码树、不需要真实 API key——你拿到的是确定性的、按序列切换的回复，而不是真模型。

> 属于 [**dsh-plugin-toolchain**](https://github.com/metal-huang/dsh-plugin-toolchain) —— 面向 DeepSeek Harness（DSH）插件作者的 13 包测试、隔离运行环境、性能基准与质量门禁工具链。

| 阶段 | 工具包 |
|---|---|
| **脚手架与单测** | [dsh-plugin-scaffold-kit](https://www.npmjs.com/package/dsh-plugin-scaffold-kit) · [dsh-plugin-testkit](https://www.npmjs.com/package/dsh-plugin-testkit) |
| **隔离环境与 E2E** | [dsh-plugin-e2e](https://www.npmjs.com/package/dsh-plugin-e2e) · [dsh-isolated-env](https://www.npmjs.com/package/dsh-isolated-env) · **dsh-llm-mock**（当前包） · [dsh-plugin-ui-actions](https://www.npmjs.com/package/dsh-plugin-ui-actions) · [dsh-session-assert](https://www.npmjs.com/package/dsh-session-assert) |
| **基准与诊断** | [dsh-plugin-bench](https://www.npmjs.com/package/dsh-plugin-bench) · [dsh-plugin-compat](https://www.npmjs.com/package/dsh-plugin-compat) · [dsh-plugin-diagnose](https://www.npmjs.com/package/dsh-plugin-diagnose) · [dsh-plugin-repro](https://www.npmjs.com/package/dsh-plugin-repro) |
| **发布与门禁** | [dsh-plugin-publish-check](https://www.npmjs.com/package/dsh-plugin-publish-check) · [dsh-plugin-gate-kit](https://www.npmjs.com/package/dsh-plugin-gate-kit) |

```js
import { startMockServer } from 'dsh-llm-mock'

const mock = await startMockServer({ sequence: ['success', 'stall', 'tool_call'] })
console.log(mock.url)   // http://127.0.0.1:8123/v1 —— 拿去当 provider 的 baseURL
await mock.close()
```

## 安装

```bash
npm i -D dsh-llm-mock
```

**Node >= 22.15.0**（`engines.dsh`：`>=0.2.2-rc.5`，实测于 `0.2.2-rc.5` 与 `0.2.3-alpha.2`）。无运行时依赖。

## 快速开始

```js
import { startMockServer } from 'dsh-llm-mock'

const mock = await startMockServer({
  port: 8123,                                  // 0 = 让系统分配空闲端口
  sequence: ['success', 'success', 'stall'],   // 每次请求消费一个，最后一个一直重复
  successText: 'done.',
  chunkSize: 4,                                // 每个 SSE 分片的字符数
  chunkDelayMs: 10,                            // 分片之间的停顿
})

console.log(mock.url)        // http://127.0.0.1:8123/v1
console.log(mock.requests)   // 实时数组：[{ behavior, model }, ...]

await mock.close()
```

把 DSH profile 的 provider 指向 `mock.url`，之后每次 chat completion 都由这个脚本回答。

## 单独运行

包根导出 `startMockServer`；`src/index.mjs` 同时也能当脚本直接跑。直接执行时会按环境变量起服务并打印一行 JSON，方便 CI 包装：

```bash
MOCK_PORT=8123 node ./node_modules/dsh-llm-mock/src/index.mjs
# {"t":"ready","url":"http://127.0.0.1:8123/v1","port":8123}
```

> ⚠️ **这个版本 `npx dsh-llm-mock` 不可用**——`package.json` 没有声明 `bin` 字段，npm 没有可执行目标。请用编程式 import，或上面 `node ./node_modules/...` 的形式。（等哪天补上 `bin` 字段，`npx` 就能用。）

## API

| 导出 | 签名 | 返回 |
|---|---|---|
| `startMockServer(opts?)` | `opts` 可省略 | `Promise<{ port, url, requests, close }>` |
| `FETCH_BAD_PORTS` | 冻结的 `number[]` | Fetch 定义的 bad port 单源，`dsh-isolated-env` 也复用它 |
| `isFetchBadPort(port)` | `number` | 端口被 Fetch 禁用时返回 `true` |
| `assertFetchAllowedPort(port)` | `number` | 禁用端口抛出带端口与原因的 `ERR_FETCH_BAD_PORT` |

返回对象：

| 字段 | 含义 |
|---|---|
| `port` | 实际监听端口（传 `port: 0` 时用它） |
| `url` | `http://<host>:<port>/v1`——拿去当 provider 的 `baseURL` |
| `requests` | 每次 chat completion 追加一项：`{ behavior, model }` |
| `close()` | `() => Promise<void>`；服务与其未完成连接都结束后才 resolve |

## `startMockServer` 选项

| 选项 | 环境变量兜底 | 默认 | 说明 |
|---|---|---|---|
| `port` | `MOCK_PORT` | `8123` | 监听端口；`0` 跳过 Fetch 禁用端口，每轮真实监听最多 probe 5 次；若叠加 5 次 `EADDRINUSE` 重试，总上限为 25 次。显式传入 6566 等禁用端口会在 `listen` 前拒绝 |
| `host` | — | `'127.0.0.1'` | 绑定地址 |
| `sequence` | `MOCK_SEQUENCE`（逗号分隔） | `['success']` | 行为序列，每次请求消费一个 |
| `successText` | `MOCK_SUCCESS_TEXT` | `'已按指令完成。'` | `success` 时流式回传的文本 |
| `chunkSize` | `MOCK_CHUNK_SIZE` | `1` | 每个 SSE 分片的字符数（下限 1） |
| `chunkDelayMs` | `MOCK_CHUNK_DELAY_MS` | `0` | 分片之间的停顿，毫秒 |
| `toolName` | `MOCK_TOOL_NAME` | `'mock_tool'` | `tool_call` 时发出的工具名 |
| `toolArguments` | `MOCK_TOOL_ARGS` | `'{}'` | 作为工具参数原样发出的 JSON 字符串 |
| `stallMs` | `MOCK_STALL_MS` | `600000` | `stall` 挂住连接的时长 |

源码 JSDoc 里出现的 `repeatLast` **并未实现**，不要传。重复行为由序列自身决定（见下文）。

## 端点

| 方法 + 路径 | 响应 |
|---|---|
| `GET .../models` | `{ object: 'list', data: [{ id: 'mock/echo', ... }] }` |
| `POST .../chat/completions` | SSE 流，或 `stream: false` 时的 JSON 响应 |
| 其它 | `404` `not found` |

两条路由都是按后缀匹配（`/models$`、`/chat/completions$`），所以不强制带 `/v1/`。

**默认走流式**：代码判的是 `body.stream !== false`，所以不传 `stream` 得到的是 SSE。要一次性 JSON 响应必须显式传 `stream: false`。

## 行为

序列按 **chat completion 请求数**逐个消费。`index` 只增不减，取用时钳制到最后一个元素——所以走到末尾之后，最后那个行为会一直重复。

| 行为 | 流式（不传 `stream` 或传 `true`） | 非流式（`stream: false`） |
|---|---|---|
| `success` | 先发 role 分片，再把 `successText` 按 `chunkSize` 切开逐片发出（间隔 `chunkDelayMs`），然后一个 `finish_reason: 'stop'` 分片，最后 `data: [DONE]` | 一个 JSON 体，`content: successText`，`finish_reason: 'stop'` |
| `stall` | 只发 role 分片，然后连接**挂住** `stallMs`，结束时没有 finish 分片——这就是制造"在飞 step"的方式 | ⚠️ 行为等同 `success`：立刻返回文本（实测约 15ms），不挂起 |
| `tool_call` | role 分片、工具调用分片（`toolName` / `toolArguments`）、`finish_reason: 'tool_calls'` 分片，最后 `data: [DONE]` | 一个 JSON 体，带 `tool_calls` 与 `finish_reason: 'tool_calls'` |

序列用尽后重复最后一项——不会拿到空行为。

## 注意事项与坑

- **默认端口是固定的（8123）。** 上一次的 mock 还活着占着端口就会 `EADDRINUSE`；直接运行的路径会打印提示，让你换 `MOCK_PORT` 或先杀掉旧进程。`port: 0` 在真实监听遇到 `EADDRINUSE` 竞争时最多重试 5 次。
- **绝不返回 Fetch bad port。** 显式非 0 禁用端口在创建 server 前失败；`port: 0` probe 遇到禁用端口会丢弃并重试。每轮真实监听最多 probe 5 次，叠加 5 次 `EADDRINUSE` 重试时总上限为 25 次，避免 6566 这类端口 listen 成功、随后 fetch 却拒绝请求。
- **序列是按 server 实例有状态的。** 每次 `startMockServer` 都从索引 0 开始，但一个长命的 server 会一直消费——第二个期望 `success` 的测试可能拿到第一个测试留下的进度。每个测试起一个新 server，或者自己算好序列。
- **`stall` 只有流式才挂住。** 传 `stream: false` 时它和 `success` 无法区分。
- **`stallMs` 默认 10 分钟**，比多数测试超时都长。定时器带 `unref`，且客户端断开时会被清掉，所以关掉的请求不会吊住进程。
- **`toolArguments` 是原样字符串**，不做解析。传 `'{"a":1}'`，别传对象。
- **`requests` 是唯一的观察面**——每次调用记录 `{ behavior, model }`。它不抓请求体，需要 payload 细节就在 DSH 侧断言。
- **`close()` 会停止接收新连接，并主动关闭所有活跃连接。** 它在 `server.close()` 后调用 `server.closeAllConnections()`，所以即使流式 `stall` 仍未结束，也会终止该连接，`await mock.close()` 不会等待 `stallMs`；无需先 abort 客户端请求。

## License

MIT
