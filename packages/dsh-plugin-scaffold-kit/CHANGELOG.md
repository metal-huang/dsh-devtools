# dsh-plugin-scaffold-kit

## 0.1.1

### Patch Changes

- 2b928ce: 发布准备（审计第 1/3 项，用户选 A 全公开）：13 个包 `private:false` + 补 `repository`（github.com/metal-huang/dsh-devtools，directory=packages/<name>）+ `publishConfig.access=public`。**仅元数据准备，未执行 npm publish。**
- de239e4: 新增 dsh-plugin-scaffold-kit：`init` 生成 DSH UI 插件仓库骨架（manifest/cordis.patch/host+client 半侧/build/e2e 配置/gate preflight）。
- 11ad751: testkit 加固（两版审查修复）：apply 幂等（去重）、失败语义明确、React 桩支持函数式更新、register/inject 返回 disposer、window===globalThis、console/定时器隔离桩、README 注明非安全隔离；testkit 与 scaffold 补包内 LICENSE。
