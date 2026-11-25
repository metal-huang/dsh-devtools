---
"dsh-plugin-testkit": patch
---

新增 dsh-plugin-testkit：沙箱执行插件客户端半侧（假 `window.__ModuleLoader__` + React 桩），抓 slot 注册并断言（逻辑级单测，不起完整 DSH）。
