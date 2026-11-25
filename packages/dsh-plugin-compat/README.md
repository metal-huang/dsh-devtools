# dsh-plugin-compat

判断「当前 DSH 环境能不能用这套工具」——**轻量、随主版本**，不做历史多版本矩阵/台账。

```bash
dsh-plugin-compat check [--dsh <dsh-cli>] [--profile web] [--json]
```

- 读当前 DSH 版本，对照本包 `package.json` 的 `engines.dsh`（下限）与 `dshTestedOn`（已实测版本列表）：
  - `OK`：当前版本在 `dshTestedOn` 里（已验证）。
  - `WARN`：在 `engines.dsh` 范围内但未在 `dshTestedOn`（次新/未验证，尽力兼容）。
  - `UNSUPPORTED`：低于下限（请升级 DSH）。
  - `UNKNOWN`：探测不到版本。
- 并跑一次**极小自测**（能否用官方 `--dump-config` 组合出 profile）确认工具在本环境真能跑。
- 退出码：可用（OK/WARN 且自测过）`0`；否则 `1`；未知子命令 `2`。

策略：只保「最新（+ 次新尽力）」；官方破坏性更新时只适配最新、更新 `dshTestedOn`，不维护历史矩阵（详见仓库 SPEC）。
