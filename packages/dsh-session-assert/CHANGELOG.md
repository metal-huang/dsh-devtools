# dsh-session-assert

## 0.1.2

### Patch Changes

- 203ea77: 发布/CI 修复：13 包 publishConfig 增 `registry: https://registry.npmjs.org/`（避免本机 npmmirror 镜像发布）、补 `engines.dsh`+`dshTestedOn`；`dsh-plugin-publish-check` 识别库/工具包（无 dsh.bundle 不再误报，client 仅按 `./client` 判定）；CI 增自举 e2e job（scaffold→build→e2e）。

## 0.1.1

### Patch Changes

- 2b928ce: 发布准备（审计第 1/3 项，用户选 A 全公开）：13 个包 `private:false` + 补 `repository`（github.com/metal-huang/dsh-devtools，directory=packages/<name>）+ `publishConfig.access=public`。**仅元数据准备，未执行 npm publish。**
- bec80e6: session-assert 加固（审查 A 的 P0/P1）：按 **zstd 帧结构/块长度**定位每帧解码（不再按魔数切帧，修复内嵌魔数截断的 P0）；`hasTurnEnd/hasAssistant` 改**结构化**（只看事件 type/role，避免用户文本/元数据假通过）；`containsText` 用解码原文（引号/反斜杠不漏）；非 zstd/损坏抛错；目录按 session 文件并按 mtime 取最新；拒绝多余位置参数；大文件上限；新增单测。
- 7b6dc41: 新增 dsh-session-assert：解码 DSH 多帧 zstd 会话日志并提供断言（turn/end、assistant、contains），供开发者/CI 直接用（薄封装，不重写官方 session 查询）。
