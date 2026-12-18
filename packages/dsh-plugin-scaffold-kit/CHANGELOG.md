# dsh-plugin-scaffold-kit

## 0.1.5

### Patch Changes

- f2b1ab4: Update repository metadata to `metal-huang/dsh-plugin-toolchain`, add task-oriented npm keywords, and add the 13-package toolchain matrix to package READMEs.
- Updated dependencies [f2b1ab4]
  - dsh-plugin-gate-kit@0.1.5

## 0.1.4

### Patch Changes

- b6719e4: browser 通道默认真起自带 `dsh-llm-mock`：`port:0`，透传 `config.mock` 的 `sequence/successText/toolName/toolArguments`，把 `mockBaseURL=mock.url` 注入隔离实例，spec ctx 带 `mock`，成功/失败/启动异常都会关闭 mock；`config.mock === false` 时不起 mock、不传 `mockBaseURL`，保留原来"死端口仅解锁输入框"的行为。`dsh-llm-mock` 的 `close()` 在 `server.close` 后立即 `closeAllConnections()` 主动终止活跃连接（含 stall 挂住的 SSE），避免 keep-on-failure 收尾时因活跃连接一直等到 `stallMs` 而卡住；`dsh-llm-mock` 的 `port:0` 改为先用临时 probe server `listen(0)` 取端口再关闭，随后真实 server 显式 `listen` 该端口，规避 WSL2(virtioproxy) 下 `listen(0)` 后 fetch/裸 TCP `ECONNREFUSED` 的问题（合法非 0 端口保持原路径，Fetch 禁用端口提前拒绝）。`init`、`examples/e2e.config.mjs`、scaffold 生成的配置统一 `channel:'chromium'`（与 quickstart 先 `install-browser` 一致），scaffold/示例 smoke spec 升级为真实 browser mock 闭环（输入→Enter→等 successText→断言 `mock.requests`），并同步更新 e2e 类型（`E2EConfig.mock` 含 `false`、`BrowserSpecContext.mock`）与中英文档（默认频道、mock 范围与边界、CI 现状）。
  
  修复 Fetch bad port：`dsh-llm-mock` 单源导出冻结名单、判断与显式校验，显式禁用端口在监听前拒绝，`port:0` probe 遇禁用端口有界重试并保留真实监听 `EADDRINUSE` 的 5 次重试；`dsh-isolated-env` 复用该判断，`freePort()` 不返回禁用端口，`startInstance` 在 home、slot 与进程副作用前拒绝显式禁用端口（含 6566）。
- 0f697de: 审查遗留修复：e2e stdio turn/end 改结构化判定（不再按文本 includes，删死字段）；gate-kit 导出 preflight 唯一真源 renderPreflightScript，scaffold 复用（含 missing-current 检测）；e2e `./instance`/`./browser` 补 types；testkit `inject` 返回 fn 的 disposer；changesets fixed 拆成"实例/E2E 栈"和"兼容/诊断"两组。
- Updated dependencies [0f697de]
  - dsh-plugin-gate-kit@0.1.4

## 0.1.3

### Patch Changes

- 首次通过 Trusted Publishing（OIDC）流水线发布，验证各包的 trusted publisher 配置。无功能变更。

## 0.1.2

### Patch Changes

- 203ea77: 发布/CI 修复：13 包 publishConfig 增 `registry: https://registry.npmjs.org/`（避免本机 npmmirror 镜像发布）、补 `engines.dsh`+`dshTestedOn`；`dsh-plugin-publish-check` 识别库/工具包（无 dsh.bundle 不再误报，client 仅按 `./client` 判定）；CI 增自举 e2e job（scaffold→build→e2e）。

## 0.1.1

### Patch Changes

- 2b928ce: 发布准备（审计第 1/3 项，用户选 A 全公开）：13 个包 `private:false` + 补 `repository`（github.com/metal-huang/dsh-devtools，directory=packages/<name>）+ `publishConfig.access=public`。**仅元数据准备，未执行 npm publish。**
- de239e4: 新增 dsh-plugin-scaffold-kit：`init` 生成 DSH UI 插件仓库骨架（manifest/cordis.patch/host+client 半侧/build/e2e 配置/gate preflight）。
- 11ad751: testkit 加固（两版审查修复）：apply 幂等（去重）、失败语义明确、React 桩支持函数式更新、register/inject 返回 disposer、window===globalThis、console/定时器隔离桩、README 注明非安全隔离；testkit 与 scaffold 补包内 LICENSE。
