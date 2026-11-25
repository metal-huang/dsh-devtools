---
"dsh-plugin-ui-actions": patch
"dsh-plugin-e2e": patch
---

抽离 dsh-plugin-ui-actions（DSH UI 自动化动作库，从 dsh-plugin-e2e/src/browser.mjs 移出）；e2e/browser 改为转发 dsh-plugin-ui-actions（向后兼容），e2e 增加依赖。
