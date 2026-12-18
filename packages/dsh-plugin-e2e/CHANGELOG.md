# Changelog

## 0.2.14

### Patch Changes

- Updated dependencies [a227ba7]
  - dsh-isolated-env@0.2.14
  - dsh-llm-mock@0.2.14
  - dsh-plugin-ui-actions@0.2.14

## 0.2.13

### Patch Changes

- f2b1ab4: Update repository metadata to `metal-huang/dsh-plugin-toolchain`, add task-oriented npm keywords, and add the 13-package toolchain matrix to package READMEs.
- Updated dependencies [f2b1ab4]
  - dsh-isolated-env@0.2.13
  - dsh-llm-mock@0.2.13
  - dsh-plugin-ui-actions@0.2.13
  - dsh-session-assert@0.1.5

## 0.2.12

### Patch Changes

- b9df5cd: 加固运行时清理与并发所有权：槽和 home 登记锁使用随机代际 token 及原子旁路回收，活 PID 不再因旧时间戳被抢；`reset-slots` 只处理死槽/符合条件的无主槽，不再删除用户登记或 registry 锁。新建临时 home 写入所有权 marker，默认清理拒绝无/坏 marker，旧目录只能通过显式 legacy dry-run 或带正年龄的确认命令清理。插件链接只 unlink 已确认的 symlink/junction，空占位目录仅 rmdir，并支持 stdio 显式外部 home。`stop()`、`killActiveInstances()` 与 stdio home 清理返回直接清理结果；清理异常不再阻断槽释放或后续 child，`clean` 对真实读取/删除失败非零退出。`sweep({ protectedHomes })` 仅本次保护真实目录且不写 registry，CLI 传 plugin 本身；调用方应传需要保护的目录本身，勿故意传更上层祖先或根目录，以免大范围候选被跳过（fail-safe，但可能不清理）。
  
  browser/http/stdio/desktop 四条 E2E 车道统一使用幂等 SIGINT/SIGTERM 收尾和清理账本，普通结束与信号退出复用同一清理路径；stdio 在资源创建前或创建中收到信号会中止后续启动，并回收已创建或在途资源。summary 在资源清理与 sweep 完成后统一写入，`cleanup` 记录各步骤结果，`cleanupErrors` 独立保留真实清理异常且不覆盖原 spec 错误。实例停止、mock/SDK/app 关闭、home 删除或 sweep 的真实失败会令 `summary.failed=true`，普通退出为 1（信号退出仍为 130/143）；user-home、in-use、too-new、unowned、legacy-unowned、dryRun、missing 等预期跳过不判为失败。
- Updated dependencies [b9df5cd]
  - dsh-isolated-env@0.2.12
  - dsh-llm-mock@0.2.12
  - dsh-plugin-ui-actions@0.2.12

## 0.2.11

### Patch Changes

- b6719e4: browser 通道默认真起自带 `dsh-llm-mock`：`port:0`，透传 `config.mock` 的 `sequence/successText/toolName/toolArguments`，把 `mockBaseURL=mock.url` 注入隔离实例，spec ctx 带 `mock`，成功/失败/启动异常都会关闭 mock；`config.mock === false` 时不起 mock、不传 `mockBaseURL`，保留原来"死端口仅解锁输入框"的行为。`dsh-llm-mock` 的 `close()` 在 `server.close` 后立即 `closeAllConnections()` 主动终止活跃连接（含 stall 挂住的 SSE），避免 keep-on-failure 收尾时因活跃连接一直等到 `stallMs` 而卡住；`dsh-llm-mock` 的 `port:0` 改为先用临时 probe server `listen(0)` 取端口再关闭，随后真实 server 显式 `listen` 该端口，规避 WSL2(virtioproxy) 下 `listen(0)` 后 fetch/裸 TCP `ECONNREFUSED` 的问题（合法非 0 端口保持原路径，Fetch 禁用端口提前拒绝）。`init`、`examples/e2e.config.mjs`、scaffold 生成的配置统一 `channel:'chromium'`（与 quickstart 先 `install-browser` 一致），scaffold/示例 smoke spec 升级为真实 browser mock 闭环（输入→Enter→等 successText→断言 `mock.requests`），并同步更新 e2e 类型（`E2EConfig.mock` 含 `false`、`BrowserSpecContext.mock`）与中英文档（默认频道、mock 范围与边界、CI 现状）。
  
  修复 Fetch bad port：`dsh-llm-mock` 单源导出冻结名单、判断与显式校验，显式禁用端口在监听前拒绝，`port:0` probe 遇禁用端口有界重试并保留真实监听 `EADDRINUSE` 的 5 次重试；`dsh-isolated-env` 复用该判断，`freePort()` 不返回禁用端口，`startInstance` 在 home、slot 与进程副作用前拒绝显式禁用端口（含 6566）。
- 0f697de: 审查遗留修复：e2e stdio turn/end 改结构化判定（不再按文本 includes，删死字段）；gate-kit 导出 preflight 唯一真源 renderPreflightScript，scaffold 复用（含 missing-current 检测）；e2e `./instance`/`./browser` 补 types；testkit `inject` 返回 fn 的 disposer；changesets fixed 拆成"实例/E2E 栈"和"兼容/诊断"两组。
- cd0463f: 安全加固：新增 `assertSafeHome` 硬拦截与 `safeRemoveHome` 安全删除（先做位置断言、再列出目录内容、删不掉大声报错不静默），堵住 PowerShell `$home` 只读内置变量导致隔离 home 回落到真实用户目录、继而误删用户数据的隐患；新增 `DSH_E2E_DRY_RUN` 只读演练与 `script:safety` 静态门禁。
- Updated dependencies [b6719e4]
- Updated dependencies [cd0463f]
  - dsh-isolated-env@0.2.11
  - dsh-llm-mock@0.2.11
  - dsh-plugin-ui-actions@0.2.11

## 0.2.10

### Patch Changes

- Updated dependencies
  - dsh-llm-mock@0.2.10
  - dsh-isolated-env@0.2.10
  - dsh-plugin-ui-actions@0.2.10

## 0.2.9

### Patch Changes

- **修 A 路 CR 的 P1：stdio 车道绕过并发闸门，且自建 home 无保护**

  - `stdio` 车道此前自己 `mkdtemp('dsh-e2e-stdio-')`，**不走 `startInstance`/`acquireSlot`**：① 不受 CPU 峰值修复的并发上限约束；② 该前缀正好在 `OWN_PREFIXES` 内，却没有任何保护登记——**另一个进程的 `sweep` 会删掉正在使用的它**（已实测复现：`removed=["dsh-e2e-stdio-PROBE"]`）。
  - 现在：`runStdioLane` 先 `acquireSlot()`（`config.maxParallel` 可调），主体抽为 `runStdioLaneBody`，`finally` 无条件 `release()`；home 一律 `registerUserHome()` 跨进程保护。
  - WSL 实测：stdio PASS、槽归零、输出 `[sweep] 跳过: user-home` 证明 home 已被保护。

  已知 P2（记档，未改）：`sweep()` 的年龄参数名 `olderThanMs` 是历史遗留的乱码式命名，功能正常；因改名属 breaking change、且本次改动风险大于收益，**保留原名**，留待后续大版本一并整理。
- Updated dependencies
  - dsh-isolated-env@0.2.9
  - dsh-llm-mock@0.2.9
  - dsh-plugin-ui-actions@0.2.9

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
- Updated dependencies
  - dsh-isolated-env@0.2.8
  - dsh-llm-mock@0.2.8
  - dsh-plugin-ui-actions@0.2.8

## 0.2.7

### Patch Changes

- **补文档（发布前 CR 的教训：能力没文档 = 没被验证）**：

  - `dsh-isolated-env` README 重写：列出全部导出、`startInstance` **全部 11 个选项**、**home 所有权表**（自建会删 / 你传的永不删，且跨进程有效）、并发闸门行为、`sweep` 的 4 种跳过原因、`clean/slots/reset-slots` 用法、Node >= 22.15 前置。
  - `dsh-plugin-e2e` README 补：**完整配置字段表**（含此前完全没提的 `home`/`maxParallel`/`keepHome`/`keepOnFailure`/`headless`/`mock`/`desktopExe`）、**「临时目录与清理」专节**（什么情况会删、什么情况永不删、如何关闭自动清理）、并发控制、Node 版本前置。
  - 同步修 `--help` 与文档不一致：e2e 补 `--keep-on-failure`/`--no-sweep`，`dsh-isolated-env` 补 `reset-slots` 与「用户资产永不删」说明。

  背景：外部消费方只走了 README 教的 happy path（不设 home、不用 bench、直接拼 bin 路径），因此 `home` 误删、bench 解析失败这类问题长期没被发现——补文档是让这些路径进入视野的第一步。
- Updated dependencies
  - dsh-isolated-env@0.2.7
  - dsh-llm-mock@0.2.7
  - dsh-plugin-ui-actions@0.2.7

## 0.2.6

### Patch Changes

- **修复发布前对抗 CR 发现的两个 P0/P1**：

  - **P0 `dsh-plugin-bench` 无法定位 e2e**：`dsh-plugin-e2e` 的 `exports["."]` 上一轮加了 `types`/`import` 条件却没加 `default`，导致 CJS 的 `require.resolve('dsh-plugin-e2e')` 报 `ERR_PACKAGE_PATH_NOT_EXPORTED`——bench 正常 `run` 直接退出 1（`--dry-run` 绕过所以门禁没抓到）。现在 `exports["."]` 补 `default` 条件，bench 恢复用 `require.resolve` 反推包根。
  - **P1 Node 版本未声明**：`dsh-session-assert`（及 e2e stdio 解码）依赖 `node:zlib` 的 zstd API，官方文档标注 `Added in: v23.8.0, v22.15.0`。此前未声明 `engines.node`，在 Node 22.14 上 import 即 SyntaxError。现在 13 包统一 `engines.node >=22.15.0`，且 session-assert 改为**用到解码时**才抛可行动报错（提示升级 Node），不再在 import 期崩。
- Updated dependencies
  - dsh-session-assert@0.1.3
  - dsh-isolated-env@0.2.6
  - dsh-llm-mock@0.2.6
  - dsh-plugin-ui-actions@0.2.6

## 0.2.5

### Patch Changes

- Updated dependencies
  - dsh-isolated-env@0.2.5
  - dsh-llm-mock@0.2.5
  - dsh-plugin-ui-actions@0.2.5

## 0.2.4

### Patch Changes

- WSL/Linux 实测发现并修复：`sweep` 会把**调用方指定的 home**（`DSH_E2E_HOME`/`opts.home`，若恰好落在本库前缀下）当成残留删掉。现在登记并识别 `user-home`，一律跳过、永不删除；跳过原因细分为 `user-home`/`in-use`/`too-new`/`error` 并在 CLI 与 e2e 输出中显示（此前统一显示"使用中/未到期"，容易误判）。新增单测锁定该行为。
- Updated dependencies
  - dsh-isolated-env@0.2.4
  - dsh-llm-mock@0.2.4
  - dsh-plugin-ui-actions@0.2.4

## 0.2.3

### Patch Changes

- 自查发现并修复三处缺口（此前只做了一半）：
  - **`updateSlotHome` 会串写**：原来遍历本进程所有槽、把同一个 home 写进每个槽。改为 `acquireSlot` 返回的 release 带 `setHome()`，只改自己那个槽（同进程并发多实例不再互相覆盖）。
  - **`sweep` 从未自动调用**：现在 `dsh-plugin-e2e run` 结束（browser/http/stdio/desktop 四条 lane）会自动 sweep 残留临时 home，`olderThanMs` 取本次运行时长，只清"比本次更早"的；可用 `--no-sweep` 或 `DSH_E2E_NO_SWEEP=1` 关闭；输出 `[sweep] 清理残留…`。
  - 抽出 `finishLane`/`autoSweep`，避免三条 lane 各写一遍导致复杂度超基线。
- Updated dependencies
  - dsh-isolated-env@0.2.3
  - dsh-llm-mock@0.2.3
  - dsh-plugin-ui-actions@0.2.3

## 0.2.2

### Patch Changes

- Updated dependencies
  - dsh-isolated-env@0.2.2
  - dsh-llm-mock@0.2.2
  - dsh-plugin-ui-actions@0.2.2

## 0.2.1

### Patch Changes

- 对抗审查（GLM）后修复：
  - **P1**：`startInstance` 准备阶段（建目录/seed/profile/link/patch/预留端口）整段包进 try/catch —— 任一步失败都释放并发槽并清自建 home（此前 `linkPlugin` 抛错会漏槽，且活 pid 占槽不会自愈，导致同进程后续启动全部卡到超时）；新增回归测试。
  - **P2**：`acquireSlot` 把 home 记进 `owner.json`，`sweep()` 跨进程跳过"活槽正在用的 home"（此前另一个进程 `clean` 会删掉正在跑的实例目录）。
  - **P2**：`--max-parallel` 严格校验（`0`=不限、非法值 exit 2 并给用法，不再静默走默认/被当成 e2e 失败）。
- Updated dependencies
  - dsh-isolated-env@0.2.1
  - dsh-llm-mock@0.2.1
  - dsh-plugin-ui-actions@0.2.1

## 0.2.0

### Minor Changes

- 库层补齐并发与清理能力（CPU 峰值与磁盘残留的根因）：
  - **全局 N 槽并发闸门**：`acquireSlot()`（`%TEMP%/dsh-e2e-slots/`，跨 worktree/跨项目有效），`startInstance` 默认走闸门，容量按 CPU 折算（上限 8），`DSH_E2E_MAX_PARALLEL` 覆盖（0=不限），死槽按 pid/年龄自动回收；`dsh-plugin-e2e run --max-parallel N` 透传。
  - **全局 sweep**：`sweep()` 按前缀+年龄清理残留临时 home，跳过使用中的；只清本库前缀（`dsh-isolated-env-`/`dsh-e2e-stdio-`），**绝不碰 DSH 自身的 dsh-acl/dsh-spill 等**。
  - **CLI**：新增 `dsh-isolated-env clean [--older-than 分钟] [--dry-run]` / `slots` / `reset-slots`。
  - 修 P2：`killActiveInstances` 连带清理自建 home（信号强杀后不再残留）；stdio spawn 失败快速失败（不再等 30s 超时）。
  - 重构：抽出 `makeHelpers`（browser/desktop 共用）与 `reclaimStaleSlot`，并修正 helper 契约（`enableSetting/mockPost/typeDraft/clickAttr/rects` 仍接收 page 首参）。

### Patch Changes

- Updated dependencies
  - dsh-isolated-env@0.2.0
  - dsh-llm-mock@0.2.0
  - dsh-plugin-ui-actions@0.2.0

## 0.1.4

### Patch Changes

- 对抗审查（GLM）后修复：新增 `killActiveInstances` 并在 e2e 的 SIGINT/SIGTERM 处理器先杀"启动在途"子进程（修复 POSIX 因 detached 导致在途 Ctrl+C 泄漏的 P1）；stdio 车道把 initialize 移入 try/finally（失败也关 sdk）、`startSdk` 增加 error 监听；失败删自建 home 前也等 500ms。新增"在途 killActiveInstances"回归测试。
- Updated dependencies
  - dsh-isolated-env@0.1.4
  - dsh-llm-mock@0.1.4
  - dsh-plugin-ui-actions@0.1.4

## 0.1.3

### Patch Changes

- 修复启动失败路径的子进程泄漏（CPU/孤儿实例根因）：`startInstance` 在超时/error/提前退出时先 `killChild`（Windows 进程树 / POSIX 进程组）并清理自建 home 再抛错；e2e `main().catch` 强制 `process.exit(1)`，browser 车道加 SIGINT/SIGTERM 回收，stdio 子进程失败也 kill；新增"启动失败回收子进程"回归测试。
- Updated dependencies
  - dsh-isolated-env@0.1.3
  - dsh-llm-mock@0.1.3
  - dsh-plugin-ui-actions@0.1.3

## 0.1.2

### Patch Changes

- 203ea77: 发布/CI 修复：13 包 publishConfig 增 `registry: https://registry.npmjs.org/`（避免本机 npmmirror 镜像发布）、补 `engines.dsh`+`dshTestedOn`；`dsh-plugin-publish-check` 识别库/工具包（无 dsh.bundle 不再误报，client 仅按 `./client` 判定）；CI 增自举 e2e job（scaffold→build→e2e）。
- cb032b8: 审查后修复（P0+P1+P2）：isolated-env `stop()` 只删自建临时 home（不再误删调用方传入的 home，数据保护）；publish-check `--pack` 校验 exports/bin/main/types 是否真进 tarball；e2e 补 `--help` 与 config 缺失友好报错、`--json` 人类日志改走 stderr、stdio 车道改用 dsh-session-assert 的帧结构解码、根入口补齐 seedWorkspace/mockPatch、types 接入 exports；compat `runFileChecks` 对库/工具包不再误报 client；diagnose 增加参数校验与非 profile 目录报错；repro toolVersion 读自身版本；publish-check/gate-kit `--help` 退出码统一；changesets fixed 组纳入 ui-actions。
- Updated dependencies [203ea77]
- Updated dependencies [cb032b8]
- Updated dependencies [4efef5e]
  - dsh-isolated-env@0.1.2
  - dsh-llm-mock@0.1.2
  - dsh-plugin-ui-actions@0.1.2
  - dsh-session-assert@0.1.2

## 0.1.1

### Patch Changes

- f40a972: 修复对抗审查发现：e2e 恢复 `private` 与兼容 subpath 导出（`./instance` 转发 dsh-isolated-env、`./skill` 文件导出）；doctor 声明 `dsh-plugin-compat` 运行时依赖并按包名导入；release 校验子命令（未知命令退出 2）；lockfile 去除 npmmirror resolved URL。
- 2b928ce: 发布准备（审计第 1/3 项，用户选 A 全公开）：13 个包 `private:false` + 补 `repository`（github.com/metal-huang/dsh-devtools，directory=packages/<name>）+ `publishConfig.access=public`。**仅元数据准备，未执行 npm publish。**
- a79b508: 发布前元数据修正（外部审计 1–5 中可立即修项）：内部依赖由 `*` 改为 `^0.1.0`（npm 不会把 `*` 改写成实际版本；发布时必须确切范围）；移除 dsh-plugin-e2e 的 `exports["./skill"]`（.md 无法作为模块子路径 import，技能仍随包发布并经 `print-skill` 读取）；删除误放在仓库根、会在每次 push/PR 变红的 `.github/workflows/e2e.yml`（消费者 CI 模板保留在 `docs/test/ci/`）。
- e29156c: 第二轮对抗审查修复：doctor 补 README 与 repository；e2e 的 TS `Lane` 补 `desktop`；release 识别 repository 占位符；compat 参数校验（未知参数退出 2、支持 --help）；各包补包内 LICENSE。
- 1bdfcd8: ui-kit 抽取收尾（审查 B 的 P2 清理）：e2e 移除迁移后冗余的 pngjs/pixelmatch 依赖（仅 ui-kit 用），ui-kit 删除未被调用的 sha256 死代码与 createHash import。
- 4a4e257: 抽离 dsh-plugin-ui-actions（DSH UI 自动化动作库，从 dsh-plugin-e2e/src/browser.mjs 移出）；e2e/browser 改为转发 dsh-plugin-ui-actions（向后兼容），e2e 增加依赖。
- Updated dependencies [2b928ce]
- Updated dependencies [e29156c]
- Updated dependencies [1bdfcd8]
- Updated dependencies [4a4e257]
  - dsh-isolated-env@0.1.1
  - dsh-llm-mock@0.1.1
  - dsh-plugin-ui-actions@0.1.1

All notable changes to this project are documented here. Format: Keep a Changelog; versioning: SemVer.

## [0.1.0]

### Added
- Plugin-agnostic DSH plugin E2E runner `dsh-plugin-e2e` with three lanes (`browser` / `http` / `stdio`).
- Isolated `dsh web` instance orchestration: temp `DSH_HOME`, shipped `web` profile, plugin junction wiring, mock provider, workspace seeding, token URL capture.
- Self-contained scriptable OpenAI-compatible mock server (`success` / `stall` / `tool_call`).
- Perception: `events.json`, per-step screenshots, Playwright `trace.zip`, `summary.json`.
- Browser helpers (`enableSetting` / `mockPost` / `typeDraft` / `clickAttr` / `click` / `waitFor` / `smoke` / `rects` / `shot` / `golden` / `aria`) and pixel/aria golden asserts.
- CLI subcommands: `run` / `init` / `print-skill` / `install-skill` / `mock-server` / `install-browser`.
- Bundled `skill/SKILL.md` for consumer onboarding; TypeScript types for spec contexts.
- `--json` machine-readable result; `trace: on-failure` default; `failOnPageError` option; `--keep-on-failure` reports instance URL in summary.

### Notes
- Electron desktop (`_electron`) lane is a documented roadmap item (template only).
- Requires a DSH runtime (`dsh` CLI) and a browser; Linux also needs chromium system libs + `fonts-noto-cjk` (for CJK screenshots).
