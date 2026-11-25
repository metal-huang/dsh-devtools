# dsh-plugin-diagnose

## 0.1.1

### Patch Changes

- f40a972: 修复对抗审查发现：e2e 恢复 `private` 与兼容 subpath 导出（`./instance` 转发 dsh-isolated-env、`./skill` 文件导出）；doctor 声明 `dsh-plugin-compat` 运行时依赖并按包名导入；release 校验子命令（未知命令退出 2）；lockfile 去除 npmmirror resolved URL。
- 2b928ce: 发布准备（审计第 1/3 项，用户选 A 全公开）：13 个包 `private:false` + 补 `repository`（github.com/metal-huang/dsh-devtools，directory=packages/<name>）+ `publishConfig.access=public`。**仅元数据准备，未执行 npm publish。**
- a79b508: 发布前元数据修正（外部审计 1–5 中可立即修项）：内部依赖由 `*` 改为 `^0.1.0`（npm 不会把 `*` 改写成实际版本；发布时必须确切范围）；移除 dsh-plugin-e2e 的 `exports["./skill"]`（.md 无法作为模块子路径 import，技能仍随包发布并经 `print-skill` 读取）；删除误放在仓库根、会在每次 push/PR 变红的 `.github/workflows/e2e.yml`（消费者 CI 模板保留在 `docs/test/ci/`）。
- e29156c: 第二轮对抗审查修复：doctor 补 README 与 repository；e2e 的 TS `Lane` 补 `desktop`；release 识别 repository 占位符；compat 参数校验（未知参数退出 2、支持 --help）；各包补包内 LICENSE。
- Updated dependencies [a32fa5a]
- Updated dependencies [2b928ce]
- Updated dependencies [7862f78]
- Updated dependencies [e29156c]
  - dsh-plugin-compat@0.1.1
