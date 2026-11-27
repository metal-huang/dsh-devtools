# dsh-llm-mock

## 0.2.10

### Patch Changes

- 修复 `dsh-llm-mock` 的 bin 在 Linux/macOS 上无法执行的问题：`src/index.mjs` 缺少 shebang（`#!/usr/bin/env node`），`npx` 生成的 `.bin` 软链在 POSIX 下会把 `.mjs` 当 shell 脚本跑（报 `//: Permission denied`）。同时补 `--help`（此前 bin 被调用会直接起服务占端口，导致 bin 冒烟测试失败）。

  Windows 上因 `.bin` 是 `.cmd` 包装而未暴露；此问题在 CI 的 ubuntu runner 上才显现。

## 0.2.9

No changes in this release.

## 0.2.8

### Patch Changes

- **消费者视角 CR 的四类修复 + 新增消费者冒烟门禁**：

  - **P1 `e2e init --dir` 不生效**：`initScaffold` 此前完全忽略 `--dir`、固定写 cwd（USAGE 却宣称支持）。现按 `--dir`/位置参数解析目标目录，并加回归测试。
  - **P1 `keepHome` 保留的 home 会被下一次 sweep 删掉**：保留 = 用户要留，现在 `cleanupAfterChild` 在 `keepHome` 时也 `registerUserHome()` 登记为用户资产（跨进程有效），加回归测试。
  - **P1 TS 类型契约与实现相反**：`types/index.d.ts` 把 `h.click/waitFor/smoke` 声明成 `page` 首参，实际注入是 `click(sel)`/`waitFor(sel)`/`smoke(attr)`。已按实现改正。
  - **P1 无 DSH 时首次报错不可行动**：`创建 profile 失败` 现在附带"可能未安装 DSH / `DSH_CLI` 指错"的下一步提示与当前 CLI 路径。
  - **P1 危险开关不可发现**：`skill/SKILL.md` 补「临时目录与清理」「并发上限」「Node >= 22.15」三节；`--help` 补 `--no-sweep`/`--keep-on-failure`；`dsh-isolated-env --help` 补 `reset-slots` 与「用户资产永不删」。
  - **P2 `dsh-llm-mock` README 的 monorepo 路径**：改为 `npx dsh-llm-mock`（消费者可用），源码路径标注仅仓库内。

  **新增 `gate/consumer_smoke.mjs`（已接入 `npm run check`）**：13 包逐个 `npm pack` → 装进独立临时项目 → 验证 ESM `import`、CJS `require.resolve`、每个 `bin --help` 退出 0、以及 **bench 真实 `run`**（非 `--dry-run`）。这正是此前"包内全绿但消费者完全用不了"的盲区。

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

## 0.1.1

### Patch Changes

- 2b928ce: 发布准备（审计第 1/3 项，用户选 A 全公开）：13 个包 `private:false` + 补 `repository`（github.com/metal-huang/dsh-devtools，directory=packages/<name>）+ `publishConfig.access=public`。**仅元数据准备，未执行 npm publish。**
- e29156c: 第二轮对抗审查修复：doctor 补 README 与 repository；e2e 的 TS `Lane` 补 `desktop`；release 识别 repository 占位符；compat 参数校验（未知参数退出 2、支持 --help）；各包补包内 LICENSE。
