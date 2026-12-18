# dsh-plugin-compat

## 0.2.13

### Patch Changes

- a227ba7: - `dsh-plugin-publish-check`: fix `!` negation patterns in `package.json#files`, downgrade `./bin` prefix to warning, pass `--ignore-scripts` in `--pack`, and add zero-execution offline `audit` command (PE/ELF/Mach-O/WASM magic bytes, script executables, level-by-level BFS transitive install-script scan, bundled `node_modules`/`.map` checks).
  - `dsh-plugin-bench`: add interleaved paired A/B execution (`--interleaved`), trimmed mean / stddev / IQR / paired significance stats, and host `loadavg` telemetry.
  - `dsh-plugin-compat`: match `/error:/i` on `stderr` only to avoid YAML config false positives, and add DSH `0.3.0-rc.4` to `dshTestedOn`.
  - `dsh-isolated-env`: preserve/restore owner marker across cleanup retries and protect live-PID temp homes during `sweep()`.

## 0.2.12

### Patch Changes

- f2b1ab4: Update repository metadata to `metal-huang/dsh-plugin-toolchain`, add task-oriented npm keywords, and add the 13-package toolchain matrix to package READMEs.

## 0.2.11

### Patch Changes

- e8190af: 诊断探针清理 home 前校验其必须位于系统临时目录且带 `dsh-compat-` 前缀，拒绝危险路径并记录删除失败日志；`DSH_E2E_DRY_RUN=1` 时仍执行探针，但保留 home，并明确打印未删除的路径。

## 0.2.10

No changes in this release.

## 0.2.9

No changes in this release.

## 0.2.8

No changes in this release.

## 0.2.7

No changes in this release.

## 0.2.6

No changes in this release.

## 0.2.5

No changes in this release.

## 0.2.4

No changes in this release.

## 0.2.3

No changes in this release.

## 0.2.2

No changes in this release.

## 0.2.1

No changes in this release.

## 0.2.0

No changes in this release.

## 0.1.4

No changes in this release.

## 0.1.3

No changes in this release.

## 0.1.2

### Patch Changes

- 203ea77: 发布/CI 修复：13 包 publishConfig 增 `registry: https://registry.npmjs.org/`（避免本机 npmmirror 镜像发布）、补 `engines.dsh`+`dshTestedOn`；`dsh-plugin-publish-check` 识别库/工具包（无 dsh.bundle 不再误报，client 仅按 `./client` 判定）；CI 增自举 e2e job（scaffold→build→e2e）。
- cb032b8: 审查后修复（P0+P1+P2）：isolated-env `stop()` 只删自建临时 home（不再误删调用方传入的 home，数据保护）；publish-check `--pack` 校验 exports/bin/main/types 是否真进 tarball；e2e 补 `--help` 与 config 缺失友好报错、`--json` 人类日志改走 stderr、stdio 车道改用 dsh-session-assert 的帧结构解码、根入口补齐 seedWorkspace/mockPatch、types 接入 exports；compat `runFileChecks` 对库/工具包不再误报 client；diagnose 增加参数校验与非 profile 目录报错；repro toolVersion 读自身版本；publish-check/gate-kit `--help` 退出码统一；changesets fixed 组纳入 ui-actions。

## 0.1.1

### Patch Changes

- a32fa5a: compat 收窄：CLI 改为 `check`（当前环境判定 OK/WARN/UNSUPPORTED + 极小自测 fixture），去掉 matrix/台账/inspect；新增 `engines.dsh` 与 `dshTestedOn`；补 README。
- 2b928ce: 发布准备（审计第 1/3 项，用户选 A 全公开）：13 个包 `private:false` + 补 `repository`（github.com/metal-huang/dsh-devtools，directory=packages/<name>）+ `publishConfig.access=public`。**仅元数据准备，未执行 npm publish。**
- 7862f78: repro 安全加固（审查 P0/P1 修复）：输出递归脱敏（token/sk-/bearer/secret 等→***，修复 e2e token 泄漏的 P0）；gitHead 用被复现对象所在仓库（cwd=插件目录）；`--dsh`/目录参数存在性校验、缺值退出2；compat 的 buildCmdline 始终加引号（堵 `&` 命令注入）。
- e29156c: 第二轮对抗审查修复：doctor 补 README 与 repository；e2e 的 TS `Lane` 补 `desktop`；release 识别 repository 占位符；compat 参数校验（未知参数退出 2、支持 --help）；各包补包内 LICENSE。
