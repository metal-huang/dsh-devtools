# dsh-session-assert

[English](./README.md) | 简体中文

解码 DSH 会话日志并对它做断言：薄薄一层封装，读出多帧 zstd 日志、暴露解析后的事件，并回答 CI 真正关心的几个问题——这一轮结束了没、助手回了没、日志里有没有这段文本。它不重写官方 session 查询。

同时提供 **CLI**（`dsh-session-assert`）与**库**（6 个导出）。

> 属于 [**dsh-plugin-toolchain**](https://github.com/metal-huang/dsh-plugin-toolchain) —— 面向 DeepSeek Harness（DSH）插件作者的 13 包测试、隔离运行环境、性能基准与质量门禁工具链。

| 阶段 | 工具包 |
|---|---|
| **脚手架与单测** | [dsh-plugin-scaffold-kit](https://www.npmjs.com/package/dsh-plugin-scaffold-kit) · [dsh-plugin-testkit](https://www.npmjs.com/package/dsh-plugin-testkit) |
| **隔离环境与 E2E** | [dsh-plugin-e2e](https://www.npmjs.com/package/dsh-plugin-e2e) · [dsh-isolated-env](https://www.npmjs.com/package/dsh-isolated-env) · [dsh-llm-mock](https://www.npmjs.com/package/dsh-llm-mock) · [dsh-plugin-ui-actions](https://www.npmjs.com/package/dsh-plugin-ui-actions) · **dsh-session-assert**（当前包） |
| **基准与诊断** | [dsh-plugin-bench](https://www.npmjs.com/package/dsh-plugin-bench) · [dsh-plugin-compat](https://www.npmjs.com/package/dsh-plugin-compat) · [dsh-plugin-diagnose](https://www.npmjs.com/package/dsh-plugin-diagnose) · [dsh-plugin-repro](https://www.npmjs.com/package/dsh-plugin-repro) |
| **发布与门禁** | [dsh-plugin-publish-check](https://www.npmjs.com/package/dsh-plugin-publish-check) · [dsh-plugin-gate-kit](https://www.npmjs.com/package/dsh-plugin-gate-kit) |

## 安装

```bash
npm i -D dsh-session-assert
```

**需要 Node >= 22.15.0**——解码依赖 `node:zlib` 的 zstd API（`zstdDecompressSync`），该 API 自 v22.15.0 / v23.8.0 起提供。低版本 Node 上本包仍可正常 import，只在**真正用到解码时**抛错，并给出可行动提示：

```
dsh-session-assert 需要 Node 的 zstd 支持（node:zlib.zstdDecompressSync），当前 Node <version> 没有该 API。请升级到 Node >= 22.15.0（或 >= 23.8.0）。
```

## 快速开始

```bash
# 对整个会话目录做断言
npx dsh-session-assert ~/.dsh/projects/my-app --expect-turn-end --expect-assistant

# 对单个文件断言，要机器可读输出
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

| 参数 | 作用 |
|---|---|
| `<sessionFileOrDir>` | **必填，且只允许一个。** 日志文件，或会被递归搜索的目录。 |
| `--expect-turn-end` | 除非存在 `type === 'turn/end'`（或 `'turn_end'`）的事件，否则失败。 |
| `--expect-assistant` | 除非存在看起来像助手回复的事件，否则失败。 |
| `--contains <text>` | 除非 `<text>` 作为原文子串出现在某个解码后的字符串值里，否则失败。 |
| `--json` | 输出 `{ file, checks: { events, turnEnd, assistant, contains }, failures }`，替代人类可读摘要。 |
| `--help`、`-h` | 打印用法。 |

不带 `--json` 时的输出：

```
session: /path/to/session.v4.jsonl.zstd
  events=4 turnEnd=true assistant=true

=== ✓ 断言通过 ===
```

**退出码：** `0` 所有要求的断言通过；`1` 断言失败，或日志读取/解码失败；`2` 参数错误（未知参数、缺 `<sessionFileOrDir>`、`--contains` 缺值、多余位置参数）。

## API

共 6 个导出。

| 导出 | 签名 | 返回 | 行为 |
|---|---|---|---|
| `decodeZstdFrames` | `decodeZstdFrames(buf)` | `Buffer[]` | 按**帧结构**把多帧 buffer 切成帧并逐帧解压，每帧返回一个 buffer。非 zstd 输入或帧头损坏则抛错。 |
| `readSessionLog` | `readSessionLog(path)` | `{ file, events, text }` | 定位日志文件（文件或目录）、解码、拼接各帧、按行解析成 JSON 事件。 |
| `hasTurnEnd` | `hasTurnEnd(events)` | `boolean` | 存在 `type === 'turn/end'` 或 `'turn_end'` 的事件时为 `true`。 |
| `hasAssistant` | `hasAssistant(events)` | `boolean` | 存在 `type` 以 `assistant/` 开头、或 `data.role === 'assistant'`、或 `role === 'assistant'` 的事件时为 `true`。 |
| `assistantText` | `assistantText(events)` | `string` | 把 `assistant/*` 事件里所有字符串值拼起来，每个事件一行。 |
| `containsText` | `containsText(events, needle)` | `boolean` | 任一事件里任一字符串值按原文包含 `needle` 时为 `true`。 |

### `readSessionLog` 返回值

| 字段 | 类型 | 含义 |
|---|---|---|
| `file` | `string` | 实际解码的文件（给目录时由目录解析得出）。 |
| `events` | `any[]` | 每个非空行一个解析后的 JSON 对象。解析失败的行变成 `{ raw: '<该行>' }`，不会中断整次读取。 |
| `text` | `string` | 完整解码后的文本，尚未按行切分。 |

### 日志文件定位

给**文件**就原样使用。给**目录**则递归搜索匹配 `/^session.*\.(jsonl\.)?zstd$/i` 的文件，胜出者是：

1. 任一 `session.v4*` 文件；否则
2. **`mtime` 最新**的那个。

注意规则 1 优先于 mtime——已实测：更旧的 `session.v4.jsonl.zstd` 会被选中，而不是更新的 `session.other.jsonl.zstd`。

## 注意事项

- **帧按 zstd 帧结构定位，不靠扫魔数。** 解码器依次走过帧头（`Frame_Header_Descriptor`、window descriptor、dictionary ID、content-size 字段），再逐个块读 3 字节块头和块长度，并处理 RLE 块与可选的 4 字节校验和。如果按 `28 b5 2f fd` 扫描切分，压缩负载里恰好出现这几个字节时就会截断帧——这个场景有专门的回归测试。
- **非 zstd 或损坏输入直接抛错**，绝不会被当成普通文本静默处理：`不是 zstd 帧（偏移 N）` / `zstd 帧头解析失败（偏移 N）`，`readSessionLog` 另加 `不是 zstd 会话日志（未找到 zstd 魔数）: <file>`。末帧之后的尾部空白是容忍的。
- **断言是结构化的。** `hasTurnEnd` / `hasAssistant` 只读事件的 `type` / `role` 字段，所以一条**内容里含** "turn/end" 或 "assistant" 的用户消息不会造成假通过。只有 `containsText` 看自由文本，而且匹配的是**解码后**的字符串，引号与反斜杠都不需要 JSON 转义。
- `assistantText` 与 `containsText` 都会递归下钻嵌套值——对象、数组、以及数组里的对象。
- **256 MB 上限。** 超过 256 MB 的日志会被拒绝（`会话日志过大(>256MB)，拒绝载入`）。
- `--contains` 缺值、或值以 `-` 开头时，以退出码 2 拒绝，而不会被当成文本读掉。
- 这是「解码 + 断言」的一层，不是 DSH 官方 session 查询的替代品——它给你事件和几个谓词，仅此而已。

## 许可证

MIT
