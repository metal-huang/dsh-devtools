# dsh-session-assert

## 0.1.5

### Patch Changes

- f2b1ab4: Update repository metadata to `metal-huang/dsh-plugin-toolchain`, add task-oriented npm keywords, and add the 13-package toolchain matrix to package READMEs.

## 0.1.4

### Patch Changes

- 首次通过 Trusted Publishing（OIDC）流水线发布，验证各包的 trusted publisher 配置。无功能变更。

## 0.1.3

### Patch Changes

- **修复发布前对抗 CR 发现的两个 P0/P1**：

  - **P0 `dsh-plugin-bench` 无法定位 e2e**：`dsh-plugin-e2e` 的 `exports["."]` 上一轮加了 `types`/`import` 条件却没加 `default`，导致 CJS 的 `require.resolve('dsh-plugin-e2e')` 报 `ERR_PACKAGE_PATH_NOT_EXPORTED`——bench 正常 `run` 直接退出 1（`--dry-run` 绕过所以门禁没抓到）。现在 `exports["."]` 补 `default` 条件，bench 恢复用 `require.resolve` 反推包根。
  - **P1 Node 版本未声明**：`dsh-session-assert`（及 e2e stdio 解码）依赖 `node:zlib` 的 zstd API，官方文档标注 `Added in: v23.8.0, v22.15.0`。此前未声明 `engines.node`，在 Node 22.14 上 import 即 SyntaxError。现在 13 包统一 `engines.node >=22.15.0`，且 session-assert 改为**用到解码时**才抛可行动报错（提示升级 Node），不再在 import 期崩。

## 0.1.2

### Patch Changes

- 203ea77: 发布/CI 修复：13 包 publishConfig 增 `registry: https://registry.npmjs.org/`（避免本机 npmmirror 镜像发布）、补 `engines.dsh`+`dshTestedOn`；`dsh-plugin-publish-check` 识别库/工具包（无 dsh.bundle 不再误报，client 仅按 `./client` 判定）；CI 增自举 e2e job（scaffold→build→e2e）。

## 0.1.1

### Patch Changes

- 2b928ce: 发布准备（审计第 1/3 项，用户选 A 全公开）：13 个包 `private:false` + 补 `repository`（github.com/metal-huang/dsh-devtools，directory=packages/<name>）+ `publishConfig.access=public`。**仅元数据准备，未执行 npm publish。**
- bec80e6: session-assert 加固（审查 A 的 P0/P1）：按 **zstd 帧结构/块长度**定位每帧解码（不再按魔数切帧，修复内嵌魔数截断的 P0）；`hasTurnEnd/hasAssistant` 改**结构化**（只看事件 type/role，避免用户文本/元数据假通过）；`containsText` 用解码原文（引号/反斜杠不漏）；非 zstd/损坏抛错；目录按 session 文件并按 mtime 取最新；拒绝多余位置参数；大文件上限；新增单测。
- 7b6dc41: 新增 dsh-session-assert：解码 DSH 多帧 zstd 会话日志并提供断言（turn/end、assistant、contains），供开发者/CI 直接用（薄封装，不重写官方 session 查询）。
