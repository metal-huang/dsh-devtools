# dsh-plugin-repro

## 0.1.1

### Patch Changes

- 2b928ce: 发布准备（审计第 1/3 项，用户选 A 全公开）：13 个包 `private:false` + 补 `repository`（github.com/metal-huang/dsh-devtools，directory=packages/<name>）+ `publishConfig.access=public`。**仅元数据准备，未执行 npm publish。**
- a79b508: 发布前元数据修正（外部审计 1–5 中可立即修项）：内部依赖由 `*` 改为 `^0.1.0`（npm 不会把 `*` 改写成实际版本；发布时必须确切范围）；移除 dsh-plugin-e2e 的 `exports["./skill"]`（.md 无法作为模块子路径 import，技能仍随包发布并经 `print-skill` 读取）；删除误放在仓库根、会在每次 push/PR 变红的 `.github/workflows/e2e.yml`（消费者 CI 模板保留在 `docs/test/ci/`）。
- 7862f78: repro 安全加固（审查 P0/P1 修复）：输出递归脱敏（token/sk-/bearer/secret 等→***，修复 e2e token 泄漏的 P0）；gitHead 用被复现对象所在仓库（cwd=插件目录）；`--dsh`/目录参数存在性校验、缺值退出2；compat 的 buildCmdline 始终加引号（堵 `&` 命令注入）。
- a412de1: repro 脱敏二次加固（审查 B 的 P0/P1 修复）：`sk-proj-*`/`sk-ant-*`（带连字符）正确脱敏；补 URL 内嵌口令、Bearer/Basic、更多密钥键名；gitHead 无 --plugin/非 git 时留空并注明（不误取工具仓库）；参数空值报错；新增 redact 单测；README 明确"启发式脱敏、发布前人工复核"。
- 6bbb810: 新增 dsh-plugin-repro：`collect` 生成复现包（版本/脱敏环境/插件 package.json/兼容诊断/可选 e2e 日志），不采集密钥。
- Updated dependencies [a32fa5a]
- Updated dependencies [2b928ce]
- Updated dependencies [7862f78]
- Updated dependencies [e29156c]
  - dsh-plugin-compat@0.1.1
