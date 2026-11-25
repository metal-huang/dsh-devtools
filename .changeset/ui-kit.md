---
"dsh-ui-kit": patch
"dsh-plugin-e2e": patch
---

抽离 dsh-ui-kit（DSH UI 自动化动作库，从 dsh-plugin-e2e/src/browser.mjs 移出）；e2e/browser 改为转发 dsh-ui-kit（向后兼容），e2e 增加依赖。
