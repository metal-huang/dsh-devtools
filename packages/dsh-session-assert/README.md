# dsh-session-assert

对 DSH **会话日志**做"解码 + 断言"的薄封装（不重写官方 session 查询，只做开发者/CI 直接可用的一层）。

```bash
dsh-session-assert <sessionFileOrDir> [--expect-turn-end] [--expect-assistant] [--contains <text>] [--json]
```

- 解码 DSH 的**多帧 zstd** 会话日志：按 **zstd 帧结构 + 块长度**逐帧定位解压（Node `zstdDecompressSync` 只解第一帧；不能按"魔数"切，否则负载内嵌魔数会截断）。**非 zstd/损坏会报错**，不会把普通文本当日志。
- 断言只看**事件结构**（`type`/`role`），避免用户文本或元数据造成假通过：`--expect-turn-end`（事件 `type==='turn/end'`）、`--expect-assistant`（`type` 以 `assistant/` 开头或 `data.role==='assistant'`）、`--contains <text>`（在解码后的字符串值里按原文匹配）。失败退出 1；未知参数/缺值/多余位置参数退出 2。
- `<sessionFileOrDir>` 给文件或会话目录均可；目录递归找 `session*.zstd`，优先 `session.v4`，否则取**修改时间最新**的会话文件。

```js
import { readSessionLog, hasTurnEnd, hasAssistant, containsText } from 'dsh-session-assert'
const { events } = readSessionLog('path/to/session-dir')
hasTurnEnd(events); hasAssistant(events); containsText(events, '你要找的文本')
```
