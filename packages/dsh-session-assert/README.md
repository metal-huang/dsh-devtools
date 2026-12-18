# dsh-session-assert

English | [简体中文](./README.zh-CN.md)

Decode DSH session logs and assert on them: a thin wrapper that reads the multi-frame zstd log, exposes the parsed events, and answers the few questions CI actually asks — did the turn end, did the assistant reply, does the log contain this text. It does not reimplement the official session query.

Ships a **CLI** (`dsh-session-assert`) and a **library** (6 exports).

> Part of [**dsh-plugin-toolchain**](https://github.com/metal-huang/dsh-plugin-toolchain) — the 13-package testing, isolated runtime, benchmarking, and quality-gate toolchain for DeepSeek Harness (DSH) plugin authors.

| Stage | Packages |
|---|---|
| **Scaffold & Unit** | [dsh-plugin-scaffold-kit](https://www.npmjs.com/package/dsh-plugin-scaffold-kit) · [dsh-plugin-testkit](https://www.npmjs.com/package/dsh-plugin-testkit) |
| **Isolated E2E & UI** | [dsh-plugin-e2e](https://www.npmjs.com/package/dsh-plugin-e2e) · [dsh-isolated-env](https://www.npmjs.com/package/dsh-isolated-env) · [dsh-llm-mock](https://www.npmjs.com/package/dsh-llm-mock) · [dsh-plugin-ui-actions](https://www.npmjs.com/package/dsh-plugin-ui-actions) · **dsh-session-assert** *(this package)* |
| **Benchmark & Diagnose** | [dsh-plugin-bench](https://www.npmjs.com/package/dsh-plugin-bench) · [dsh-plugin-compat](https://www.npmjs.com/package/dsh-plugin-compat) · [dsh-plugin-diagnose](https://www.npmjs.com/package/dsh-plugin-diagnose) · [dsh-plugin-repro](https://www.npmjs.com/package/dsh-plugin-repro) |
| **Release & Gate** | [dsh-plugin-publish-check](https://www.npmjs.com/package/dsh-plugin-publish-check) · [dsh-plugin-gate-kit](https://www.npmjs.com/package/dsh-plugin-gate-kit) |

## Install

```bash
npm i -D dsh-session-assert
```

**Requires Node >= 22.15.0** — the decoder uses `node:zlib`'s zstd API (`zstdDecompressSync`), added in v22.15.0 / v23.8.0. On an older Node the package still imports fine and only throws when decoding is actually attempted, with a message telling you to upgrade:

```
dsh-session-assert 需要 Node 的 zstd 支持（node:zlib.zstdDecompressSync），当前 Node <version> 没有该 API。请升级到 Node >= 22.15.0（或 >= 23.8.0）。
```

## Quick start

```bash
# assert on a whole session directory
npx dsh-session-assert ~/.dsh/projects/my-app --expect-turn-end --expect-assistant

# assert on one file and get machine-readable output
npx dsh-session-assert ./session.v4.jsonl.zstd --contains "all tests passed" --json
```

```js
import { readSessionLog, hasTurnEnd, hasAssistant, containsText } from 'dsh-session-assert'

const { file, events, text } = readSessionLog('path/to/session-dir')
hasTurnEnd(events) // true
hasAssistant(events) // true
containsText(events, 'all tests passed') // false
```

## CLI

```
dsh-session-assert <sessionFileOrDir> [--expect-turn-end] [--expect-assistant] [--contains <text>] [--json]
```

| Flag | Effect |
|---|---|
| `<sessionFileOrDir>` | **Required, exactly one.** A log file, or a directory that is searched recursively. |
| `--expect-turn-end` | Fail unless an event has `type === 'turn/end'` (or `'turn_end'`). |
| `--expect-assistant` | Fail unless an event looks like an assistant reply. |
| `--contains <text>` | Fail unless `<text>` appears as a literal substring of a decoded string value. |
| `--json` | Print `{ file, checks: { events, turnEnd, assistant, contains }, failures }` instead of the human summary. |
| `--help`, `-h` | Print usage. |

Output without `--json`:

```
session: /path/to/session.v4.jsonl.zstd
  events=4 turnEnd=true assistant=true

=== ✓ 断言通过 ===
```

**Exit codes:** `0` all requested assertions passed; `1` an assertion failed, or the log could not be read/decoded; `2` bad arguments (unknown flag, missing `<sessionFileOrDir>`, missing `--contains` value, extra positional argument).

## API

All 6 exports.

| Export | Signature | Returns | Behavior |
|---|---|---|---|
| `decodeZstdFrames` | `decodeZstdFrames(buf)` | `Buffer[]` | Splits a multi-frame buffer into frames by **frame structure**, decompresses each, and returns one buffer per frame. Throws on non-zstd input or a corrupt frame header. |
| `readSessionLog` | `readSessionLog(path)` | `{ file, events, text }` | Resolves the log file (file or directory), decodes it, joins the frames, and parses one JSON event per line. |
| `hasTurnEnd` | `hasTurnEnd(events)` | `boolean` | `true` when some event has `type === 'turn/end'` or `'turn_end'`. |
| `hasAssistant` | `hasAssistant(events)` | `boolean` | `true` when some event has a `type` starting with `assistant/`, or `data.role === 'assistant'`, or `role === 'assistant'`. |
| `assistantText` | `assistantText(events)` | `string` | Concatenates every string value found in `assistant/*` events, one event per line. |
| `containsText` | `containsText(events, needle)` | `boolean` | `true` when any string value in any event contains `needle` literally. |

### `readSessionLog` return value

| Field | Type | Meaning |
|---|---|---|
| `file` | `string` | The file actually decoded (resolved from a directory when needed). |
| `events` | `any[]` | One parsed JSON object per non-blank line. A line that fails to parse becomes `{ raw: '<line>' }` rather than aborting the read. |
| `text` | `string` | The fully decoded text, before line splitting. |

### Log file resolution

Given a **file**, it is used as-is. Given a **directory**, the search is recursive for names matching `/^session.*\.(jsonl\.)?zstd$/i`, and the winner is:

1. any `session.v4*` file, otherwise
2. the file with the **newest `mtime`**.

Note that rule 1 wins even when a non-v4 file was modified more recently — verified: an older `session.v4.jsonl.zstd` is picked over a newer `session.other.jsonl.zstd`.

## Notes

- **Frames are located by zstd frame structure, not by scanning for the magic number.** The decoder walks the frame header (`Frame_Header_Descriptor`, window descriptor, dictionary ID, content-size field), then each block's 3-byte header and block size, honouring RLE blocks and the optional 4-byte checksum. Scanning for `28 b5 2f fd` would truncate a frame whose compressed payload happens to contain those bytes — there is a regression test for exactly that case.
- **Non-zstd or corrupt input throws**, it is never silently treated as plain text: `不是 zstd 帧（偏移 N）` / `zstd 帧头解析失败（偏移 N）`, and `readSessionLog` adds `不是 zstd 会话日志（未找到 zstd 魔数）: <file>`. Trailing whitespace after the last frame is tolerated.
- **Assertions are structural.** `hasTurnEnd` / `hasAssistant` only read event `type` / `role` fields, so a user message *containing* the text "turn/end" or "assistant" cannot produce a false pass. Only `containsText` looks at free text, and it matches the **decoded** string, so quotes and backslashes need no JSON escaping.
- `assistantText` and `containsText` both walk nested values recursively — objects, arrays, and objects inside arrays.
- **256 MB cap.** A log file larger than 256 MB is refused (`会话日志过大(>256MB)，拒绝载入`).
- `--contains` with no value, or with a value starting with `-`, is rejected with exit code 2 rather than being read as text.
- This is a decoding-and-assertion layer, not a replacement for DSH's official session query — it gives you the events and a handful of predicates, nothing more.

## License

MIT
