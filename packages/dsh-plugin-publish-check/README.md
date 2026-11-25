# dsh-plugin-publish-check

发布体检（publish-readiness）for DSH plugins。检查包目录能否顺利、规范地发布。

```bash
dsh-plugin-publish-check check --dir <pluginDir>          # 人读
dsh-plugin-publish-check check --dir <pluginDir> --json   # 机读
dsh-plugin-publish-check check --dir <pluginDir> --pack   # 附带 npm pack --dry-run
```

检查项：`name/version/private/license/repository/description`；`main/types/bin/exports` 目标是否真实存在；`files` 项是否存在；`dsh.bundle` + `patch` + `client.js`；运行时 `dependencies`；可选 `npm pack --dry-run`。
退出码：`0` 通过（可含警告）/`1` 有错误。
