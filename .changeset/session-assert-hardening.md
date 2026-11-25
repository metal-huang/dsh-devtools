---
"dsh-session-assert": patch
---

session-assert 加固（审查 A 的 P0/P1）：按 **zstd 帧结构/块长度**定位每帧解码（不再按魔数切帧，修复内嵌魔数截断的 P0）；`hasTurnEnd/hasAssistant` 改**结构化**（只看事件 type/role，避免用户文本/元数据假通过）；`containsText` 用解码原文（引号/反斜杠不漏）；非 zstd/损坏抛错；目录按 session 文件并按 mtime 取最新；拒绝多余位置参数；大文件上限；新增单测。
