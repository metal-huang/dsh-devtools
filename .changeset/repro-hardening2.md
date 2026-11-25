---
"dsh-plugin-repro": patch
---

repro 脱敏二次加固（审查 B 的 P0/P1 修复）：`sk-proj-*`/`sk-ant-*`（带连字符）正确脱敏；补 URL 内嵌口令、Bearer/Basic、更多密钥键名；gitHead 无 --plugin/非 git 时留空并注明（不误取工具仓库）；参数空值报错；新增 redact 单测；README 明确"启发式脱敏、发布前人工复核"。
