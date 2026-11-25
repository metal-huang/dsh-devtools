# dsh-plugin-diagnose

诊断「DSH 插件装了但没生效」。**版本感知**：先报 DSH 版本，再做文件级检查（跨版本稳定），可选接官方 `--dump-config` 补充。

```bash
dsh-plugin-diagnose --profile-dir <profileDir> [--plugin <pkgName>] [--dsh <dsh-cli>] [--dump]
```

- `--profile-dir`：某个 profile 目录（如 `~/.dsh/profiles/desktop`）。
- `--plugin`：只查某个插件包；不给则查该 profile 的全部 dependencies。
- `--dsh`：给 dsh CLI 以探测版本（并可 `--dump`）。
- `--dump`：额外跑官方 `--dump-config`，抓 patch 警告（desktop profile 被官方拒绝时自动降级为仅文件级检查）。

检查：依赖是否声明 / `node_modules` 是否安装（悬空链接）/ 插件 `package.json` / `dsh.bundle` / `cordis.patch.yml` 是否存在 / `client.js` 产物是否存在。结论 `✓ 健康` 或 `✗ N 个问题`；有问题退出码 1。
