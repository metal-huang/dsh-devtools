# dsh-llm-mock

English | [简体中文](./README.zh-CN.md)

A self-contained, **OpenAI-compatible, scriptable mock LLM server** for DSH plugin development, testing and CI. No DSH source tree, no real API key — you get deterministic, sequenced replies instead of a real model.

> Part of [**dsh-plugin-toolchain**](https://github.com/metal-huang/dsh-plugin-toolchain) — the 13-package testing, isolated runtime, benchmarking, and quality-gate toolchain for DeepSeek Harness (DSH) plugin authors.

| Stage | Packages |
|---|---|
| **Scaffold & Unit** | [dsh-plugin-scaffold-kit](https://www.npmjs.com/package/dsh-plugin-scaffold-kit) · [dsh-plugin-testkit](https://www.npmjs.com/package/dsh-plugin-testkit) |
| **Isolated E2E & UI** | [dsh-plugin-e2e](https://www.npmjs.com/package/dsh-plugin-e2e) · [dsh-isolated-env](https://www.npmjs.com/package/dsh-isolated-env) · **dsh-llm-mock** *(this package)* · [dsh-plugin-ui-actions](https://www.npmjs.com/package/dsh-plugin-ui-actions) · [dsh-session-assert](https://www.npmjs.com/package/dsh-session-assert) |
| **Benchmark & Diagnose** | [dsh-plugin-bench](https://www.npmjs.com/package/dsh-plugin-bench) · [dsh-plugin-compat](https://www.npmjs.com/package/dsh-plugin-compat) · [dsh-plugin-diagnose](https://www.npmjs.com/package/dsh-plugin-diagnose) · [dsh-plugin-repro](https://www.npmjs.com/package/dsh-plugin-repro) |
| **Release & Gate** | [dsh-plugin-publish-check](https://www.npmjs.com/package/dsh-plugin-publish-check) · [dsh-plugin-gate-kit](https://www.npmjs.com/package/dsh-plugin-gate-kit) |

```js
import { startMockServer } from 'dsh-llm-mock'

const mock = await startMockServer({ sequence: ['success', 'stall', 'tool_call'] })
console.log(mock.url)   // http://127.0.0.1:8123/v1  — use as the provider baseURL
await mock.close()
```

## Install

```bash
npm i -D dsh-llm-mock
```

**Node >= 22.15.0** (`engines.dsh`: `>=0.2.2-rc.5`, tested on `0.2.2-rc.5` and `0.2.3-alpha.2`). There are no runtime dependencies.

## Quick start

```js
import { startMockServer } from 'dsh-llm-mock'

const mock = await startMockServer({
  port: 8123,                                  // 0 = let the OS pick a free port
  sequence: ['success', 'success', 'stall'],   // consumed one per request, last one repeats
  successText: 'done.',
  chunkSize: 4,                                // characters per SSE chunk
  chunkDelayMs: 10,                            // pause between chunks
})

console.log(mock.url)        // http://127.0.0.1:8123/v1
console.log(mock.requests)   // live array: [{ behavior, model }, ...]

await mock.close()
```

Point a DSH profile's provider at `mock.url` and every chat completion is answered by the script.

## Running it standalone

The package root exports `startMockServer`; `src/index.mjs` also runs as a script. When executed directly it starts a server from the environment and prints one line of JSON, which is convenient for CI wrappers:

```bash
MOCK_PORT=8123 node ./node_modules/dsh-llm-mock/src/index.mjs
# {"t":"ready","url":"http://127.0.0.1:8123/v1","port":8123}
```

> ⚠️ **`npx dsh-llm-mock` does not work in this version** — `package.json` declares no `bin` entry, so npm has nothing to execute. Use the programmatic import, or the `node ./node_modules/...` form above. (`npx` would start working the moment a `bin` field is added.)

## API

| Export | Signature | Returns |
|---|---|---|
| `startMockServer(opts?)` | `opts` is optional | `Promise<{ port, url, requests, close }>` |
| `FETCH_BAD_PORTS` | Frozen `number[]` | Fetch-defined bad ports; the single source also used by `dsh-isolated-env` |
| `isFetchBadPort(port)` | `number` | `true` when Fetch blocks the port |
| `assertFetchAllowedPort(port)` | `number` | Throws `ERR_FETCH_BAD_PORT` with the port and reason when blocked |

The returned object:

| Field | Meaning |
|---|---|
| `port` | The actual listening port (useful when you passed `port: 0`) |
| `url` | `http://<host>:<port>/v1` — the value to use as a provider `baseURL` |
| `requests` | Array appended to on every chat completion: `{ behavior, model }` |
| `close()` | `() => Promise<void>`; resolves once the server and its open connections are done |

## `startMockServer` options

| Option | Env fallback | Default | Meaning |
|---|---|---|---|
| `port` | `MOCK_PORT` | `8123` | Listening port; `0` skips Fetch-blocked ports with up to 5 probes per listen attempt (25 probes total across 5 `EADDRINUSE` retries). An explicit bad port such as `6566` is rejected before `listen` |
| `host` | — | `'127.0.0.1'` | Bind address |
| `sequence` | `MOCK_SEQUENCE` (comma-separated) | `['success']` | Behaviors, one per request |
| `successText` | `MOCK_SUCCESS_TEXT` | `'已按指令完成。'` | Text streamed back for `success` |
| `chunkSize` | `MOCK_CHUNK_SIZE` | `1` | Characters per SSE chunk (clamped to ≥ 1) |
| `chunkDelayMs` | `MOCK_CHUNK_DELAY_MS` | `0` | Delay between chunks, ms |
| `toolName` | `MOCK_TOOL_NAME` | `'mock_tool'` | Tool name emitted for `tool_call` |
| `toolArguments` | `MOCK_TOOL_ARGS` | `'{}'` | Raw JSON string emitted as the tool arguments |
| `stallMs` | `MOCK_STALL_MS` | `600000` | How long a `stall` holds the connection |

`repeatLast` appears in the source's JSDoc but is **not implemented** — do not pass it. Reuse is controlled by the sequence itself (see below).

## Endpoints

| Method + path | Response |
|---|---|
| `GET .../models` | `{ object: 'list', data: [{ id: 'mock/echo', ... }] }` |
| `POST .../chat/completions` | SSE stream, or a JSON completion when `stream: false` |
| Anything else | `404` `not found` |

Both routes are matched by suffix (`/models$`, `/chat/completions$`), so `/v1/...` is not required.

**Streaming is the default**: the code checks `body.stream !== false`, so omitting `stream` gives you SSE. Pass `stream: false` explicitly for a single JSON body.

## Behaviors

The sequence is consumed **one entry per chat-completion request**. `index` only ever increases, and the picker clamps to the last entry — so the final behavior repeats forever once you reach it.

| Behavior | Streaming (`stream` omitted or `true`) | Non-streaming (`stream: false`) |
|---|---|---|
| `success` | Role chunk, then `successText` in `chunkSize` pieces (with `chunkDelayMs` between), a `finish_reason: 'stop'` chunk, then `data: [DONE]` | One JSON body, `content: successText`, `finish_reason: 'stop'` |
| `stall` | Role chunk only, then the connection **hangs** for `stallMs` and ends with no finish chunk — this is how you manufacture an in-flight step | ⚠️ Behaves like `success`: returns the text immediately (measured ~15 ms), no stall |
| `tool_call` | Role chunk, tool-call deltas (`toolName` / `toolArguments`), a `finish_reason: 'tool_calls'` chunk, then `data: [DONE]` | One JSON body with `tool_calls` and `finish_reason: 'tool_calls'` |

If the sequence runs out, the last entry repeats — you cannot get an empty behavior.

## Notes and pitfalls

- **The default port is fixed (8123).** A stale mock still holding it gives `EADDRINUSE`; the direct-run path prints a hint telling you to change `MOCK_PORT` or kill the old process. With `port: 0`, a real-listen `EADDRINUSE` race is retried up to 5 times.
- **Fetch bad ports are never returned.** An explicit non-zero bad port fails before server creation; `port: 0` discards a bad-port probe and retries. Each real-listen attempt makes at most 5 probes, so the nested 5-attempt `EADDRINUSE` retry loop can make 25 probes in total. This prevents the server from listening successfully on a port such as `6566` that `fetch` then rejects.
- **The sequence is stateful per server.** Each `startMockServer` call starts again at index 0, but a long-lived server keeps consuming — a second test that expects `success` may get whatever the first one left off at. Start a fresh server per test, or account for the sequence.
- **`stall` needs streaming to stall.** With `stream: false` it is indistinguishable from `success`.
- **`stallMs` defaults to 10 minutes**, longer than most test timeouts. The timer is `unref`'d and cleared when the client disconnects, so a closed request does not keep the process alive.
- **`toolArguments` is emitted verbatim as a string**, not parsed. Pass `'{"a":1}'`, not an object.
- **`requests` is the only inspection surface** — it records `{ behavior, model }` per call. There is no body capture, so assert on the DSH side if you need payload details.
- **`close()` stops listening and actively closes all active connections.** It calls `server.closeAllConnections()` after `server.close()`, so even an unanswered streaming `stall` is terminated and `await mock.close()` does not wait for `stallMs`. You do not need to abort the client request first.

## License

MIT
