# dsh-isolated-env

## 0.1.4

### Patch Changes

- 对抗审查（GLM）后修复：新增 `killActiveInstances` 并在 e2e 的 SIGINT/SIGTERM 处理器先杀"启动在途"子进程（修复 POSIX 因 detached 导致在途 Ctrl+C 泄漏的 P1）；stdio 车道把 initialize 移入 try/finally（失败也关 sdk）、`startSdk` 增加 error 监听；失败删自建 home 前也等 500ms。新增"在途 killActiveInstances"回归测试。

## 0.1.3

### Patch Changes

- 修复启动失败路径的子进程泄漏（CPU/孤儿实例根因）：`startInstance` 在超时/error/提前退出时先 `killChild`（Windows 进程树 / POSIX 进程组）并清理自建 home 再抛错；e2e `main().catch` 强制 `process.exit(1)`，browser 车道加 SIGINT/SIGTERM 回收，stdio 子进程失败也 kill；新增"启动失败回收子进程"回归测试。

## 0.1.2

### Patch Changes

- 203ea77: 发布/CI 修复：13 包 publishConfig 增 `registry: https://registry.npmjs.org/`（避免本机 npmmirror 镜像发布）、补 `engines.dsh`+`dshTestedOn`；`dsh-plugin-publish-check` 识别库/工具包（无 dsh.bundle 不再误报，client 仅按 `./client` 判定）；CI 增自举 e2e job（scaffold→build→e2e）。
- cb032b8: 审查后修复（P0+P1+P2）：isolated-env `stop()` 只删自建临时 home（不再误删调用方传入的 home，数据保护）；publish-check `--pack` 校验 exports/bin/main/types 是否真进 tarball；e2e 补 `--help` 与 config 缺失友好报错、`--json` 人类日志改走 stderr、stdio 车道改用 dsh-session-assert 的帧结构解码、根入口补齐 seedWorkspace/mockPatch、types 接入 exports；compat `runFileChecks` 对库/工具包不再误报 client；diagnose 增加参数校验与非 profile 目录报错；repro toolVersion 读自身版本；publish-check/gate-kit `--help` 退出码统一；changesets fixed 组纳入 ui-actions。
- 4efef5e: stop() 在 Windows 上改为先 `taskkill /T` 再兜底 kill，并在删除自建 home 前等待进程句柄释放——修复真实 DSH 子进程/端口/home 残留（既有问题，最终验收发现）。文档与 backlog 同步对齐（desktop 驱动已实现、--json 纯 stdout、发布状态）。

## 0.1.1

### Patch Changes

- 2b928ce: 发布准备（审计第 1/3 项，用户选 A 全公开）：13 个包 `private:false` + 补 `repository`（github.com/metal-huang/dsh-devtools，directory=packages/<name>）+ `publishConfig.access=public`。**仅元数据准备，未执行 npm publish。**
- e29156c: 第二轮对抗审查修复：doctor 补 README 与 repository；e2e 的 TS `Lane` 补 `desktop`；release 识别 repository 占位符；compat 参数校验（未知参数退出 2、支持 --help）；各包补包内 LICENSE。
