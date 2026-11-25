# dsh-plugin-compat

## 0.1.1

### Patch Changes

- a32fa5a: compat 收窄：CLI 改为 `check`（当前环境判定 OK/WARN/UNSUPPORTED + 极小自测 fixture），去掉 matrix/台账/inspect；新增 `engines.dsh` 与 `dshTestedOn`；补 README。
- 2b928ce: 发布准备（审计第 1/3 项，用户选 A 全公开）：13 个包 `private:false` + 补 `repository`（github.com/metal-huang/dsh-devtools，directory=packages/<name>）+ `publishConfig.access=public`。**仅元数据准备，未执行 npm publish。**
- 7862f78: repro 安全加固（审查 P0/P1 修复）：输出递归脱敏（token/sk-/bearer/secret 等→***，修复 e2e token 泄漏的 P0）；gitHead 用被复现对象所在仓库（cwd=插件目录）；`--dsh`/目录参数存在性校验、缺值退出2；compat 的 buildCmdline 始终加引号（堵 `&` 命令注入）。
- e29156c: 第二轮对抗审查修复：doctor 补 README 与 repository；e2e 的 TS `Lane` 补 `desktop`；release 识别 repository 占位符；compat 参数校验（未知参数退出 2、支持 --help）；各包补包内 LICENSE。
