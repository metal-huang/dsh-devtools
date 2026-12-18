# dsh-plugin-publish-check

## 0.2.0

### Minor Changes

- a227ba7: - `dsh-plugin-publish-check`: fix `!` negation patterns in `package.json#files`, downgrade `./bin` prefix to warning, pass `--ignore-scripts` in `--pack`, and add zero-execution offline `audit` command (PE/ELF/Mach-O/WASM magic bytes, script executables, level-by-level BFS transitive install-script scan, bundled `node_modules`/`.map` checks).
  - `dsh-plugin-bench`: add interleaved paired A/B execution (`--interleaved`), trimmed mean / stddev / IQR / paired significance stats, and host `loadavg` telemetry.
  - `dsh-plugin-compat`: match `/error:/i` on `stderr` only to avoid YAML config false positives, and add DSH `0.3.0-rc.4` to `dshTestedOn`.
  - `dsh-isolated-env`: preserve/restore owner marker across cleanup retries and protect live-PID temp homes during `sweep()`.

### Patch Changes

- Updated dependencies [a227ba7]
  - dsh-plugin-compat@0.2.13

## 0.1.5

### Patch Changes

- f2b1ab4: Update repository metadata to `metal-huang/dsh-plugin-toolchain`, add task-oriented npm keywords, and add the 13-package toolchain matrix to package READMEs.
- Updated dependencies [f2b1ab4]
  - dsh-plugin-compat@0.2.12

## 0.1.4

### Patch Changes

- b6719e4: client 产物检查改为复用 `dsh-plugin-compat` 的 `clientEntryPath(pkg)`：先按 `exports['./client']` 声明的路径（字符串、由受支持条目组成的数组，以及 `default` / `import` / `require` / `node` 条件对象；其它条件不解析）判定，声明路径存在即通过；声明路径不存在或未声明时可回退根 `client.js`；两者都不存在才报错，detail 指向声明路径。修复真实插件把产物放 `lib/client.js` 时被误报「client.js 缺失」。同时声明 `dsh-plugin-compat` 为运行时依赖，双语 README 的 client 规则同步更新。
- Updated dependencies [e8190af]
  - dsh-plugin-compat@0.2.11

## 0.1.3

### Patch Changes

- 首次通过 Trusted Publishing（OIDC）流水线发布，验证各包的 trusted publisher 配置。
- 新增跨平台 bin 静态检查：JS 命令必须有 `#!/usr/bin/env node` shebang，且 bin 路径不得以 `./` 开头；防「tarball 正常但 POSIX 安装后命令不可执行」与 npm 发布时移除 bin。

## 0.1.2

### Patch Changes

- 203ea77: 发布/CI 修复：13 包 publishConfig 增 `registry: https://registry.npmjs.org/`（避免本机 npmmirror 镜像发布）、补 `engines.dsh`+`dshTestedOn`；`dsh-plugin-publish-check` 识别库/工具包（无 dsh.bundle 不再误报，client 仅按 `./client` 判定）；CI 增自举 e2e job（scaffold→build→e2e）。
- cb032b8: 审查后修复（P0+P1+P2）：isolated-env `stop()` 只删自建临时 home（不再误删调用方传入的 home，数据保护）；publish-check `--pack` 校验 exports/bin/main/types 是否真进 tarball；e2e 补 `--help` 与 config 缺失友好报错、`--json` 人类日志改走 stderr、stdio 车道改用 dsh-session-assert 的帧结构解码、根入口补齐 seedWorkspace/mockPatch、types 接入 exports；compat `runFileChecks` 对库/工具包不再误报 client；diagnose 增加参数校验与非 profile 目录报错；repro toolVersion 读自身版本；publish-check/gate-kit `--help` 退出码统一；changesets fixed 组纳入 ui-actions。

## 0.1.1

### Patch Changes

- f40a972: 修复对抗审查发现：e2e 恢复 `private` 与兼容 subpath 导出（`./instance` 转发 dsh-isolated-env、`./skill` 文件导出）；doctor 声明 `dsh-plugin-compat` 运行时依赖并按包名导入；release 校验子命令（未知命令退出 2）；lockfile 去除 npmmirror resolved URL。
- 2b928ce: 发布准备（审计第 1/3 项，用户选 A 全公开）：13 个包 `private:false` + 补 `repository`（github.com/metal-huang/dsh-devtools，directory=packages/<name>）+ `publishConfig.access=public`。**仅元数据准备，未执行 npm publish。**
- e29156c: 第二轮对抗审查修复：doctor 补 README 与 repository；e2e 的 TS `Lane` 补 `desktop`；release 识别 repository 占位符；compat 参数校验（未知参数退出 2、支持 --help）；各包补包内 LICENSE。
