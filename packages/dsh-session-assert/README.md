# dsh-session-assert

对 DSH **会话日志**做"解码 + 断言"的薄封装（不重写官方 session 查询，只做开发者/CI 直接可用的一层）。

```bash
dsh-session-assert <sessionFileOrDir> [--expect-turn-end] [--expect-assistant] [--contains <text>] [--json]
```

- 解码 DSH 的**多帧 zstd** 会话日志（`session.v4.jsonl.zstd`）：按 zstd 帧魔数切帧逐帧解压（Node `zstdDecompressSync` 只解第一帧）。
- 断言：`--expect-turn-end`、`--expect-assistant`、`--contains <text>`；失败退出 1；未知参数退出 2。
- `<sessionFileOrDir>` 给文件或会话目录均可（目录内自动挑 `session.v4*`/`.zstd`）。

```js
import { readSessionLog, hasTurnEnd, hasAssistant, containsText } from 'dsh-session-assert'
const { events } = readSessionLog('path/to/session-dir')
hasAssistant(events) // true/false
```
