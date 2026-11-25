# dsh-plugin-scaffold-kit

一键生成新 **DSH UI 插件**仓库骨架（结构对齐官方 `decoration` 模板）。

```bash
dsh-plugin-scaffold-kit init --dir ./my-plugin --name @local/my-plugin [--id my-plugin] [--slot conversation.composer.dock] [--force]
```

生成内容：
- `package.json`（`exports . / ./client`、`dsh.bundle.patch` + `dsh.client.inject`、`scripts.build`）
- `index.js`（Host 半侧）、`src/client.js`（客户端半侧，`window.__ModuleLoader__.load` + slot 注册）
- `build.mjs`（把 `src/client.js` 复制成 `client.js` 并加 GENERATED 头）
- `cordis.patch.yml`（insert bundle 行）
- `e2e.config.mjs` + `e2e/smoke.spec.mjs`（最小冒烟，接 dsh-plugin-e2e）
- `gate/preflight.mjs`（跨 OS 原生包 preflight）
- `README.md`、`.gitignore`

目标已存在 `package.json` 时需 `--force` 覆盖。生成后：`npm install && npm run build` 生成 `client.js`，再 `dsh-plugin-publish-check check` / `dsh-plugin-e2e run`。
