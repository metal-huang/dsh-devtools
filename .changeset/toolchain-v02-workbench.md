---
'dsh-plugin-publish-check': patch
'dsh-plugin-scaffold-kit': minor
'dsh-plugin-toolchain': minor
---

- `dsh-plugin-publish-check`: neutralize `prepare` lifecycle script execution during `--pack` on npm 10 (Node 22), where `pacote/DirFetcher` ignores `--ignore-scripts`, via POSIX no-op `--script-shell` + `--foreground-scripts=false` and zero-script `npm-packlist` / fail-closed fallback on Windows npm < 11.
- `dsh-plugin-scaffold-kit`: add 3 DSH 0.3 compliant templates (`host-tool` default, `ui-panel`, `fullstack`) with zero internal UI primitive imports, `--dsw-alias-*` theme tokens, `locale/{en,zh}.json`, `icon.svg`, unified `dsh-e2e.config.mjs`, and passing `node:test` suites.
- `dsh-plugin-toolchain`: add unified `create`, `graduate` (lossless `.dsh-created-plugins/<id>` migration with structured `package.json`/`cordis.patch.yml`/`__ModuleLoader__.load` updates and explicit `unresolvedReferences`), and isolated one-shot worker `verify` (`V0` static / `V1` unit / `V2` load / `V3` e2e with IPC report transport and `'partial'` status), plus 2 strictly read-only Agent planning tools (`dsh_toolchain_project_plan`, `dsh_toolchain_verify_plan`) and the official Plugins-page UI workbench (`plugins.tab`, `plugins.detail.section`, `plugins.add.actions`) backed by `ToolchainService` and `ctx.connection.fetch.register`.
- Release note: when versioning/publishing this release, synchronize `dsh-plugin-toolchain`'s dependency lower bound on `dsh-plugin-scaffold-kit` from `^0.1.5` to `^0.2.0` so standalone consumers always pull the 3-template scaffold API (`SCAFFOLD_TEMPLATES`, `DEFAULT_TEMPLATE`, `DEFAULT_SLOT`, `renderTemplate`).
