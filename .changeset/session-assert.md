---
"dsh-session-assert": patch
---

新增 dsh-session-assert：解码 DSH 多帧 zstd 会话日志并提供断言（turn/end、assistant、contains），供开发者/CI 直接用（薄封装，不重写官方 session 查询）。
