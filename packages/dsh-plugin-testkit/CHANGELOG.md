# dsh-plugin-testkit

## 0.1.5

### Patch Changes

- f2b1ab4: Update repository metadata to `metal-huang/dsh-plugin-toolchain`, add task-oriented npm keywords, and add the 13-package toolchain matrix to package READMEs.

## 0.1.4

### Patch Changes

- 0f697de: 审查遗留修复：e2e stdio turn/end 改结构化判定（不再按文本 includes，删死字段）；gate-kit 导出 preflight 唯一真源 renderPreflightScript，scaffold 复用（含 missing-current 检测）；e2e `./instance`/`./browser` 补 types；testkit `inject` 返回 fn 的 disposer；changesets fixed 拆成"实例/E2E 栈"和"兼容/诊断"两组。

## 0.1.3

### Patch Changes

- 首次通过 Trusted Publishing（OIDC）流水线发布，验证各包的 trusted publisher 配置。无功能变更。

## 0.1.2

### Patch Changes

- 203ea77: 发布/CI 修复：13 包 publishConfig 增 `registry: https://registry.npmjs.org/`（避免本机 npmmirror 镜像发布）、补 `engines.dsh`+`dshTestedOn`；`dsh-plugin-publish-check` 识别库/工具包（无 dsh.bundle 不再误报，client 仅按 `./client` 判定）；CI 增自举 e2e job（scaffold→build→e2e）。

## 0.1.1

### Patch Changes

- 2b928ce: 发布准备（审计第 1/3 项，用户选 A 全公开）：13 个包 `private:false` + 补 `repository`（github.com/metal-huang/dsh-devtools，directory=packages/<name>）+ `publishConfig.access=public`。**仅元数据准备，未执行 npm publish。**
- 11ad751: testkit 加固（两版审查修复）：apply 幂等（去重）、失败语义明确、React 桩支持函数式更新、register/inject 返回 disposer、window===globalThis、console/定时器隔离桩、README 注明非安全隔离；testkit 与 scaffold 补包内 LICENSE。
- 6ebebe8: 新增 dsh-plugin-testkit：沙箱执行插件客户端半侧（假 `window.__ModuleLoader__` + React 桩），抓 slot 注册并断言（逻辑级单测，不起完整 DSH）。
