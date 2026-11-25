# dsh-plugin-repro

一键收集「复现包」附到 issue：版本 + 环境（脱敏）+ 插件 `package.json` + profile 诊断 + 可选 e2e 日志。

```bash
dsh-plugin-repro collect --out ./repro --plugin <插件目录> --profile-dir <profile目录> --dsh <dsh-cli> --logs <e2e产物目录> --note "复现说明"
```

产出目录 `dsh-repro-<时间戳>/`：
- `manifest.json`：工具/Node/平台/DSH 版本/git HEAD/note
- `env.json`：`DSH_CLI`/`DSH_E2E_HOME`/cwd（**脱敏，不 dump 全环境**）
- `plugin.package.json`：插件清单（若给 `--plugin`）
- `profile-checks.json`：复用 dsh-plugin-compat 的检查（若给 `--profile-dir`）
- `logs-summary.json` / `logs-events.json`：复制 e2e 产物（若给 `--logs`）
- `README.txt`

**不采集密钥**：不会读取/拷贝 `.env`、`credentials` 等敏感文件。
