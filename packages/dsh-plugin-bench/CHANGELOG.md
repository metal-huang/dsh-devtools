# dsh-plugin-bench

## 0.2.0

### Minor Changes

- a227ba7: - `dsh-plugin-publish-check`: fix `!` negation patterns in `package.json#files`, downgrade `./bin` prefix to warning, pass `--ignore-scripts` in `--pack`, and add zero-execution offline `audit` command (PE/ELF/Mach-O/WASM magic bytes, script executables, level-by-level BFS transitive install-script scan, bundled `node_modules`/`.map` checks).
  - `dsh-plugin-bench`: add interleaved paired A/B execution (`--interleaved`), trimmed mean / stddev / IQR / paired significance stats, and host `loadavg` telemetry.
  - `dsh-plugin-compat`: match `/error:/i` on `stderr` only to avoid YAML config false positives, and add DSH `0.3.0-rc.4` to `dshTestedOn`.
  - `dsh-isolated-env`: preserve/restore owner marker across cleanup retries and protect live-PID temp homes during `sweep()`.

### Patch Changes

- dsh-plugin-e2e@0.2.14

## 0.1.7

### Patch Changes

- f2b1ab4: Update repository metadata to `metal-huang/dsh-plugin-toolchain`, add task-oriented npm keywords, and add the 13-package toolchain matrix to package READMEs.
- Updated dependencies [f2b1ab4]
  - dsh-plugin-e2e@0.2.13

## 0.1.6

### Patch Changes

- 随 fixed 组（0.2.10）一同发布，验证 trusted publisher 配置。无功能变更。

## 0.1.5

### Patch Changes

- **消费者视角 CR 的四类修复 + 新增消费者冒烟门禁**：

  - **P1 `e2e init --dir` 不生效**：`initScaffold` 此前完全忽略 `--dir`、固定写 cwd（USAGE 却宣称支持）。现按 `--dir`/位置参数解析目标目录，并加回归测试。
  - **P1 `keepHome` 保留的 home 会被下一次 sweep 删掉**：保留 = 用户要留，现在 `cleanupAfterChild` 在 `keepHome` 时也 `registerUserHome()` 登记为用户资产（跨进程有效），加回归测试。
  - **P1 TS 类型契约与实现相反**：`types/index.d.ts` 把 `h.click/waitFor/smoke` 声明成 `page` 首参，实际注入是 `click(sel)`/`waitFor(sel)`/`smoke(attr)`。已按实现改正。
  - **P1 无 DSH 时首次报错不可行动**：`创建 profile 失败` 现在附带"可能未安装 DSH / `DSH_CLI` 指错"的下一步提示与当前 CLI 路径。
  - **P1 危险开关不可发现**：`skill/SKILL.md` 补「临时目录与清理」「并发上限」「Node >= 22.15」三节；`--help` 补 `--no-sweep`/`--keep-on-failure`；`dsh-isolated-env --help` 补 `reset-slots` 与「用户资产永不删」。
  - **P2 `dsh-llm-mock` README 的 monorepo 路径**：改为 `npx dsh-llm-mock`（消费者可用），源码路径标注仅仓库内。

  **新增 `gate/consumer_smoke.mjs`（已接入 `npm run check`）**：13 包逐个 `npm pack` → 装进独立临时项目 → 验证 ESM `import`、CJS `require.resolve`、每个 `bin --help` 退出 0、以及 **bench 真实 `run`**（非 `--dry-run`）。这正是此前"包内全绿但消费者完全用不了"的盲区。
- Updated dependencies
  - dsh-plugin-e2e@0.2.8

## 0.1.4

### Patch Changes

- **修复发布前对抗 CR 发现的两个 P0/P1**：

  - **P0 `dsh-plugin-bench` 无法定位 e2e**：`dsh-plugin-e2e` 的 `exports["."]` 上一轮加了 `types`/`import` 条件却没加 `default`，导致 CJS 的 `require.resolve('dsh-plugin-e2e')` 报 `ERR_PACKAGE_PATH_NOT_EXPORTED`——bench 正常 `run` 直接退出 1（`--dry-run` 绕过所以门禁没抓到）。现在 `exports["."]` 补 `default` 条件，bench 恢复用 `require.resolve` 反推包根。
  - **P1 Node 版本未声明**：`dsh-session-assert`（及 e2e stdio 解码）依赖 `node:zlib` 的 zstd API，官方文档标注 `Added in: v23.8.0, v22.15.0`。此前未声明 `engines.node`，在 Node 22.14 上 import 即 SyntaxError。现在 13 包统一 `engines.node >=22.15.0`，且 session-assert 改为**用到解码时**才抛可行动报错（提示升级 Node），不再在 import 期崩。
- Updated dependencies
  - dsh-plugin-e2e@0.2.6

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
