# dsh-plugin-bench

## 0.1.3

### Patch Changes

- Updated dependencies
  - dsh-plugin-e2e@0.2.0

## 0.1.2

### Patch Changes

- 203ea77: 发布/CI 修复：13 包 publishConfig 增 `registry: https://registry.npmjs.org/`（避免本机 npmmirror 镜像发布）、补 `engines.dsh`+`dshTestedOn`；`dsh-plugin-publish-check` 识别库/工具包（无 dsh.bundle 不再误报，client 仅按 `./client` 判定）；CI 增自举 e2e job（scaffold→build→e2e）。
- Updated dependencies [203ea77]
- Updated dependencies [cb032b8]
  - dsh-plugin-e2e@0.1.2

## 0.1.1

### Patch Changes

- e439be3: bench 加固（两版审查修复）：`--runs` 校验正整数（非法退出2）、无有效 summary 一律不算 pass、`--config` 缺值/未知/多余位置参数明确报错、支持 `--k=v`、baseline 提前校验且失败计入退出码、dry-run 校验 baseline。
- 8aaed70: 新增 dsh-plugin-bench：跑 e2e 配置 N 次统计 wall-clock 延迟（min/mean/p50/p95/max）与通过率，支持 baseline 对比（delta mean/p95）。
- 2b928ce: 发布准备（审计第 1/3 项，用户选 A 全公开）：13 个包 `private:false` + 补 `repository`（github.com/metal-huang/dsh-devtools，directory=packages/<name>）+ `publishConfig.access=public`。**仅元数据准备，未执行 npm publish。**
- a79b508: 发布前元数据修正（外部审计 1–5 中可立即修项）：内部依赖由 `*` 改为 `^0.1.0`（npm 不会把 `*` 改写成实际版本；发布时必须确切范围）；移除 dsh-plugin-e2e 的 `exports["./skill"]`（.md 无法作为模块子路径 import，技能仍随包发布并经 `print-skill` 读取）；删除误放在仓库根、会在每次 push/PR 变红的 `.github/workflows/e2e.yml`（消费者 CI 模板保留在 `docs/test/ci/`）。
- Updated dependencies [f40a972]
- Updated dependencies [2b928ce]
- Updated dependencies [a79b508]
- Updated dependencies [e29156c]
- Updated dependencies [1bdfcd8]
- Updated dependencies [4a4e257]
  - dsh-plugin-e2e@0.1.1
