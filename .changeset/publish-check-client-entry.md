---
"dsh-plugin-publish-check": patch
---

client 产物检查改为复用 `dsh-plugin-compat` 的 `clientEntryPath(pkg)`：先按 `exports['./client']` 声明的路径（字符串 / 条件对象 / 数组任一写法）判定，声明路径存在即通过；声明路径不存在或未声明时可回退根 `client.js`；两者都不存在才报错，detail 指向声明路径。修复真实插件把产物放 `lib/client.js` 时被误报「client.js 缺失」。同时声明 `dsh-plugin-compat` 为运行时依赖，双语 README 的 client 规则同步更新。
