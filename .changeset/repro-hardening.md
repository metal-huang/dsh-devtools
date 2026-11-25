---
"dsh-plugin-repro": patch
"dsh-plugin-compat": patch
---

repro 安全加固（审查 P0/P1 修复）：输出递归脱敏（token/sk-/bearer/secret 等→***，修复 e2e token 泄漏的 P0）；gitHead 用被复现对象所在仓库（cwd=插件目录）；`--dsh`/目录参数存在性校验、缺值退出2；compat 的 buildCmdline 始终加引号（堵 `&` 命令注入）。
