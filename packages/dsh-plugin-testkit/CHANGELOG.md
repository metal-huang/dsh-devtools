# dsh-plugin-testkit

## 0.1.1

### Patch Changes

- 2b928ce: 发布准备（审计第 1/3 项，用户选 A 全公开）：13 个包 `private:false` + 补 `repository`（github.com/metal-huang/dsh-devtools，directory=packages/<name>）+ `publishConfig.access=public`。**仅元数据准备，未执行 npm publish。**
- 11ad751: testkit 加固（两版审查修复）：apply 幂等（去重）、失败语义明确、React 桩支持函数式更新、register/inject 返回 disposer、window===globalThis、console/定时器隔离桩、README 注明非安全隔离；testkit 与 scaffold 补包内 LICENSE。
- 6ebebe8: 新增 dsh-plugin-testkit：沙箱执行插件客户端半侧（假 `window.__ModuleLoader__` + React 桩），抓 slot 注册并断言（逻辑级单测，不起完整 DSH）。
