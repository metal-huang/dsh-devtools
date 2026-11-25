# dsh-plugin-gate-kit

DSH 插件仓库的**最小门禁引导**：跨 OS 原生包 preflight + `init` 铺 `gate/preflight.mjs`。

```bash
dsh-plugin-gate-kit preflight --dir <pluginDir>   # 检查 node_modules 是否被另一个 OS 装过（jscpd 等原生包）
dsh-plugin-gate-kit init --dir <pluginDir>        # 写入 gate/preflight.mjs（幂等）
dsh-plugin-gate-kit check --dir <pluginDir>       # preflight + 报告 gate 组件/脚本现状
```

- **preflight**：检测 `*-windows-*`/`*-linux-*`/`*-darwin-*` 平台原生包与当前 OS 不匹配（跨系统共用 node_modules 的经典坑），以及 jscpd 缺当前平台原包。有问题退出码 1，并提示"在当前系统 npm ci"。
- 完整**四层门禁（四钩子 + 三棘轮：lint/dup/format/husky）**不在本包，按所在项目的门禁方案铺设；本包只解决"跨 OS 安全"这件刚需，并给 `init` 起步。
