# dsh-plugin-ui-actions

## 0.1.1

### Patch Changes

- 2b928ce: 发布准备（审计第 1/3 项，用户选 A 全公开）：13 个包 `private:false` + 补 `repository`（github.com/metal-huang/dsh-devtools，directory=packages/<name>）+ `publishConfig.access=public`。**仅元数据准备，未执行 npm publish。**
- 1bdfcd8: ui-kit 抽取收尾（审查 B 的 P2 清理）：e2e 移除迁移后冗余的 pngjs/pixelmatch 依赖（仅 ui-kit 用），ui-kit 删除未被调用的 sha256 死代码与 createHash import。
- 4a4e257: 抽离 dsh-plugin-ui-actions（DSH UI 自动化动作库，从 dsh-plugin-e2e/src/browser.mjs 移出）；e2e/browser 改为转发 dsh-plugin-ui-actions（向后兼容），e2e 增加依赖。
