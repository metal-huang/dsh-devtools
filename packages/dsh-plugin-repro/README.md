# dsh-plugin-repro

一键收集「复现包」附到 issue：版本 + 环境（脱敏）+ 插件 `package.json` + profile 诊断 + 可选 e2e 日志。

```bash
dsh-plugin-repro collect --out ./repro --plugin <插件目录> --profile-dir <profile目录> --dsh <dsh-cli> --logs <e2e产物目录> --note "复现说明"
```

产出目录 `dsh-repro-<时间戳>/`：
- `manifest.json`：工具/Node/平台/DSH 版本/git HEAD（取**插件所在仓库**；无 `--plugin` 或非 git 时留空并注明）/note
- `env.json`：`DSH_CLI`/`DSH_E2E_HOME`/cwd
- `plugin.package.json`：插件清单（若给 `--plugin`）
- `profile-checks.json`：复用 dsh-plugin-compat 的检查（若给 `--profile-dir`）
- `logs-summary.json` / `logs-events.json`：复制 e2e 产物（若给 `--logs`）
- `README.txt`

## 脱敏（重要）
输出前会**尽力脱敏**常见密钥形态：`sk-*`（含 `sk-proj-*`/`sk-ant-*`）、`?token=...`、`Bearer`/`Basic` 凭据、`scheme://user:pass@`/`scheme://:pass@` 内嵌口令、以及常见密钥键名（token/secret/password/apiKey/openaiKey/authorization…）。

但这是**启发式**，不能保证穷尽所有敏感信息；**发布到公开 issue 前请人工复核**。本工具**不主动读取/拷贝** `.env`、`credentials` 等敏感文件。
