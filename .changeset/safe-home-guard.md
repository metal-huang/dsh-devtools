---
"dsh-isolated-env": patch
"dsh-plugin-e2e": patch
---

安全加固：新增 `assertSafeHome` 硬拦截与 `safeRemoveHome` 安全删除（先做位置断言、再列出目录内容、删不掉大声报错不静默），堵住 PowerShell `$home` 只读内置变量导致隔离 home 回落到真实用户目录、继而误删用户数据的隐患；新增 `DSH_E2E_DRY_RUN` 只读演练与 `script:safety` 静态门禁。
