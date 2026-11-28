---
"dsh-plugin-e2e": patch
"dsh-plugin-gate-kit": patch
"dsh-plugin-scaffold-kit": patch
"dsh-plugin-testkit": patch
---

审查遗留修复：e2e stdio turn/end 改结构化判定（不再按文本 includes，删死字段）；gate-kit 导出 preflight 唯一真源 renderPreflightScript，scaffold 复用（含 missing-current 检测）；e2e `./instance`/`./browser` 补 types；testkit `inject` 返回 fn 的 disposer；changesets fixed 拆成"实例/E2E 栈"和"兼容/诊断"两组。
