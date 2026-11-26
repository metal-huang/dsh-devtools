# dsh-llm-mock

Self-contained, **OpenAI-compatible**, **scriptable** mock LLM server for DSH plugin development / testing / CI.
不依赖 DSH 源码树、不需要真实 key；用固定/序列响应替代真实模型。

```js
import { startMockServer } from 'dsh-llm-mock'

const mock = await startMockServer({
  sequence: ['success', 'stall', 'tool_call'], // 按请求顺序切换
  successText: '已按指令完成。',
  // chunkSize / chunkDelayMs / toolName / toolArguments / stallMs / port 也可配
})
// mock.url      -> http://127.0.0.1:<port>/v1   （给 DSH profile 的 baseURL）
// mock.requests -> 收到的请求记录
await mock.close()
```

- 端点：`GET /v1/models`、`POST /v1/chat/completions`（SSE 流式 & JSON 非流式）。
- 序列行为：`success`（逐块流式回复）、`stall`（挂住，制造"在飞 step"）、`tool_call`（发工具调用）。
- 环境变量兜底：`MOCK_PORT` / `MOCK_SEQUENCE` / `MOCK_SUCCESS_TEXT` / `MOCK_CHUNK_SIZE` / `MOCK_CHUNK_DELAY_MS` / `MOCK_TOOL_NAME` / `MOCK_TOOL_ARGS` / `MOCK_STALL_MS`。
- 也可用已安装包的 CLI 直接跑（**发布后的消费者用这个**）：`npx dsh-llm-mock`（打印 `{"t":"ready","url":...}`）。
  - 在本 monorepo 内开发时可直接跑源码：`node packages/dsh-llm-mock/src/index.mjs`（仅仓库内路径，装了包之后不适用）。
