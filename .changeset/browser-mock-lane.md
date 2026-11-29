---
"dsh-plugin-e2e": patch
"dsh-plugin-scaffold-kit": patch
"dsh-llm-mock": patch
---

browser 通道默认真起自带 `dsh-llm-mock`：`port:0`，透传 `config.mock` 的 `sequence/successText/toolName/toolArguments`，把 `mockBaseURL=mock.url` 注入隔离实例，spec ctx 带 `mock`，成功/失败/启动异常都会关闭 mock；`config.mock === false` 时不起 mock、不传 `mockBaseURL`，保留原来"死端口仅解锁输入框"的行为。`dsh-llm-mock` 的 `close()` 在 `server.close` 后立即 `closeAllConnections()` 主动终止活跃连接（含 stall 挂住的 SSE），避免 keep-on-failure 收尾时因活跃连接一直等到 `stallMs` 而卡住；`dsh-llm-mock` 的 `port:0` 改为先用临时 probe server `listen(0)` 取端口再关闭，随后真实 server 显式 `listen` 该端口，规避 WSL2(virtioproxy) 下 `listen(0)` 后 fetch/裸 TCP `ECONNREFUSED` 的问题（非 0 端口保持原路径）。`init`、`examples/e2e.config.mjs`、scaffold 生成的配置统一 `channel:'chromium'`（与 quickstart 先 `install-browser` 一致），scaffold/示例 smoke spec 升级为真实 browser mock 闭环（输入→Enter→等 successText→断言 `mock.requests`），并同步更新 e2e 类型（`E2EConfig.mock` 含 `false`、`BrowserSpecContext.mock`）与中英文档（默认频道、mock 范围与边界、CI 现状）。
