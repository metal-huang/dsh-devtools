# DSH 热门插件静态体检与隔离运行时延迟实测报告

本报告基于 `dsh-plugin-toolchain` 对 `awesome-dsh-plugin` 公开目录中 30 天下载量前 30 的 npm 社区插件及 3 个 `author-repo` 对照包执行离线打包体检与隔离运行时延迟测量。完整机器可读原始数据见 [data.json](./data.json)，静态交互报告页见 [index.html](./index.html)。

## 摘要

- **样本规模**：社区 Top 30（取自 `awesome-dsh-plugin.com/plugins.json` 2026-12-17 快照的 8,601 个 npm 已发布插件，按 30 天合并下载量降序去重，0 跳包），另按相同口径纳入 3 个工具链作者本人的已发布包（`@metal-huang/dsh-workspace-split`、`dsh-prompt-wit`、`dsh-session-recap`，标记 `author-repo`）。
- **静态体检（社区 Top 30）**：30 个包全部声明了 `dsh.bundle`，其中 27 个声明了客户端 UI 入口。`dsh-plugin-publish-check` 原始结果为 7 个零提示、18 个含警告、5 个含错误；复核 npm registry packument 后，5 个报错中的 4 个为 `./bin` 路径前缀（现代 npm 10.9–11.19 已自动规范化并保留 bin），实际跨平台阻断缺陷为 1 项（`dsh-union-search` 的 `bin/restore.js` 缺少 `#!/usr/bin/env node` shebang）。
- **体积与依赖（社区 Top 30）**：解压体积中位数 3.71 MiB（最小 408.1 KiB，最大 134.69 MiB）；9/30 为零运行时依赖；0/30 在自身 `package.json` 携带 `preinstall`/`install`/`postinstall` 生命周期脚本；2/30 在 tarball 内直接携带平台原生二进制（`dsh-remote` 内嵌 `node_modules/ssh2/util/pagent.exe`，`dsh-ops` 内嵌 46 个跨平台运行时二进制）。
- **隔离运行时与延迟（DSH `0.3.0-rc.4`）**：3 次独立空载隔离基线中位数为 Web 冷启动 `2048.7 ms`、SDK 启动 `1614.0 ms`、Mock-LLM 单轮对话 `p50 = 46.5 ms`（`max = 147.6 ms`）。参测的 21 个插件（18 个社区包 + 3 个作者对照包）中，20 个顺利安装并跑通 Web/SDK 启动与 3 轮 Mock-LLM 对话，1 个（`dsh-agent-compare@4.0.0`）因 `engines.dsh` 显式上限为 `0.3.0-rc.2` 被 DSH `0.3.0-rc.4` 版本守卫拒绝。
- **启动与对话增量（17 个运行成功的社区包）**：Web 冷启动增量中位数 `+363.1 ms`（范围 `+38.7 ms` 至 `+964.8 ms`），SDK 启动增量中位数 `+174.1 ms`（范围 `+47.5 ms` 至 `+763.2 ms`），Mock-LLM 单轮 p50 增量中位数 `+0.3 ms`（除 `billion-context` 三轮均高于基线 `+31.1 ms` 外，多数社区包落在 `±10 ms` 区间内）。

## 测试环境与样本筛选

| 项目 | 实测值 |
| --- | --- |
| 操作系统 / 架构 | `win32 10.0.26200 (x64)` |
| CPU | `AMD Ryzen 7 9700X 8-Core Processor`（16 逻辑线程） |
| Node.js | `v24.19.0` |
| DSH CLI | `0.3.0-rc.4`（`ELECTRON_RUN_AS_NODE=1` 无头模式） |
| 插件目录快照 | `awesome-dsh-plugin.com/plugins.json`（更新日期 `2026-12-17`，16,186 条总收录 / 8,601 条 npm 包） |
| 采样时间 | `2026-12-18T11:01:02Z` |
| 模型通道 | `dsh-llm-mock` 本地回环 OpenAI 兼容服务端（零外部 API 调用） |
| 数据隔离 | 每个测试单元使用 `dsh-isolated-env` 独立临时 `DSH_HOME` 与独立临时 `PNPM_HOME`，结束后自动调用 `safeRemoveHome` 清理，零触碰用户目录与桌面端 |

**阶段 B 筛选规则**：从社区 Top 30 中排除 tarball 内嵌原生二进制的 2 个高风险包（`#8 dsh-remote`、`#27 dsh-ops`），按 30 天下载量顺选前 18 个社区包，另纳入 3 个 `author-repo` 对照包，共 21 个包参与隔离安装与延迟基准。

## 阶段 A：Top 30 静态打包体检要点

- **包体积分化明显**：最大 5 个社区包为 `dsh-ops`（134.69 MiB，含 46 个 Windows/Linux 可执行与 DLL 文件）、`dsh-pet`（77.23 MiB，含中文字体与桌宠 `.webm` 动画）、`dsh-better-sidebar`（22.58 MiB，同时打入构建产物与 3.5 MiB 生成源码）、`dsh-prime-memory`（15.53 MiB）和 `dsh-context-compression-improved`（13.40 MiB，含两份 6.4 MiB `tokenizer.json`）。最小 5 个社区包在 `408.1 KiB – 1.46 MiB` 区间。
- **依赖数量分布**：9/30 社区包为零运行时依赖（直接打包产物）；`dsh-mnemon` 声明 23 个运行时依赖（拆分式 provider/source/strategy 子包架构）；其余 20 个社区包依赖数在 1–6 个之间。
- **打包产物冗余**：3 个社区包在 tarball 中保留了 `.map` source map（`dsh-perm-gate`、`dsh-thinking-levels`、`dsh-cheso-design`）；1 个社区包将 `node_modules/` 直接打包进 tarball（`dsh-remote`）。
- **作者对照包（3 个）**：`@metal-huang/dsh-workspace-split`（499.1 KiB）、`dsh-prompt-wit`（133.4 KiB）、`dsh-session-recap`（179.2 KiB）均为零运行时依赖，静态体检 0 错误、0 警告。

## 阶段 B：DSH 0.3.0-rc.4 隔离运行时与延迟基准

空载基线（3 次独立全新隔离 `DSH_HOME`，每次 3 轮 Mock-LLM 对话）：

- `web --dump-config` 告警：`0`；Web 冷启动中位数：`2048.7 ms`（原始值 `2048.7 / 2100.5 / 2043.5 ms`）
- `sdk --dump-config` 告警：`0`；SDK 初始化启动中位数：`1614.0 ms`（原始值 `1602.7 / 1614.0 / 1617.9 ms`）
- Mock-LLM 单轮耗时：`p50 = 46.5 ms`、`max = 147.6 ms`（3 次冷首轮 `129.9–147.6 ms`，稳态轮次 `40.3–52.5 ms`）

全部 21 个参测插件隔离实测结果（按 Web 冷启动增量排序；未成功安装条目置底）：

| 排名 | npm 包（版本） | 解压体积 | 安装耗时 | Web 启动增量 | SDK 启动增量 | 单轮 p50（增量） | 3 轮原始值 (ms) | 备注 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- | --- |
| #2 | `billion-context@0.1.219` | 9.80 MiB | 4125.5 ms | +964.8 ms | +763.2 ms | 77.6 ms (+31.1) | `308.8, 68.9, 77.6` | SDK 模板 4 条 `preset-*` patch 缺失；Web 0 告警 |
| #19 | `dsh-connect-workbuddy@5.41.0` | 6.20 MiB | 1777.0 ms | +568.3 ms | +566.9 ms | 53.9 ms (+7.4) | `183.1, 53.9, 42.3` | Web/SDK 均 0 告警 |
| #6 | `dsh-skillpie@2.3.2` | 1.93 MiB | 2482.3 ms | +472.1 ms | +372.6 ms | 46.8 ms (+0.3) | `210.9, 46.8, 41.6` | Web/SDK 均 0 告警 |
| #17 | `dsh-prime-memory@0.34.0` | 15.53 MiB | 2744.2 ms | +441.9 ms | +291.4 ms | 47.4 ms (+0.9) | `146.7, 41.2, 47.4` | 依赖 `@node-rs/jieba`、`sqlite-vec` 预编译包，未触发构建阻塞 |
| #4 | `dsh-tokenbank@0.3.26` | 1.46 MiB | 1471.8 ms | +438.5 ms | +315.5 ms | 44.1 ms (-2.4) | `207.2, 42.9, 44.1` | 零依赖，Web/SDK 均 0 告警 |
| #15 | `dsh-union-search@0.41.83` | 983.9 KiB | 2392.1 ms | +410.0 ms | +294.9 ms | 48.9 ms (+2.4) | `241.5, 48.9, 45.3` | Web/SDK 均 0 告警 |
| #18 | `dsh-perm-gate@5.10.84` | 3.20 MiB | 1915.5 ms | +397.4 ms | +174.1 ms | 44.6 ms (-1.9) | `143.2, 44.6, 44.5` | Web/SDK 均 0 告警 |
| #1 | `dsh-mobile-plugin@0.5.202` | 9.47 MiB | 4487.4 ms | +380.3 ms | +67.3 ms | 44.3 ms (-2.2) | `142.8, 44.3, 41.8` | Web/SDK 均 0 告警 |
| #5 | `dsh-windows-mcp@0.2.24` | 408.1 KiB | 1363.8 ms | +363.1 ms | +377.6 ms | 46.8 ms (+0.3) | `137.7, 46.8, 42.3` | 真实 stderr 0 告警（暴露 `compat` 工具误报，见下节） |
| #14 | `dsh-cost-meter@1.9.120` | 10.13 MiB | 1999.2 ms | +299.1 ms | +197.8 ms | 45.2 ms (-1.3) | `141.7, 45.2, 43.1` | Web/SDK 均 0 告警 |
| #7 | `dsh-context@0.97.0` | 1.63 MiB | 1500.6 ms | +191.3 ms | +128.3 ms | 55.5 ms (+9.0) | `135.8, 55.5, 42.3` | Web/SDK 均 0 告警 |
| #13 | `dsh-windows-parallel-mcp@0.39.0` | 4.53 MiB | 1616.3 ms | +189.7 ms | +95.7 ms | 45.5 ms (-1.0) | `137.4, 45.5, 43.8` | 零依赖，Web/SDK 均 0 告警 |
| #3 | `dshmarket@1.88.4` | 4.22 MiB | 1639.9 ms | +147.0 ms | +123.4 ms | 46.9 ms (+0.4) | `137.7, 46.2, 46.9` | Web/SDK 均 0 告警 |
| #10 | `dsh-better-sidebar@0.35.1` | 22.58 MiB | 2258.9 ms | +141.7 ms | +49.2 ms | 41.6 ms (-4.9) | `131.2, 41.6, 40.4` | 体积较大但后端启动开销低 |
| #12 | `dsh-pet@0.4.14` | 77.23 MiB | 7031.6 ms | +134.3 ms | +89.1 ms | 46.4 ms (-0.1) | `140.2, 46.4, 44.2` | 体积主要为静态字体与视频，启动与轮次开销低 |
| `author-repo` | `dsh-prompt-wit@0.4.4` | 133.4 KiB | 1423.3 ms | +113.2 ms | +13.7 ms | 47.9 ms (+1.4) | `131.9, 47.9, 41.9` | 作者对照包，Web/SDK 均 0 告警 |
| #11 | `dsh-browser-cdp@1.33.0` | 4.57 MiB | 1628.6 ms | +111.9 ms | +132.9 ms | 44.9 ms (-1.6) | `143.5, 44.6, 44.9` | Web/SDK 均 0 告警 |
| `author-repo` | `dsh-session-recap@0.1.0` | 179.2 KiB | 1460.6 ms | +44.7 ms | +7.8 ms | 78.9 ms (+32.4) | `168.7, 78.9, 46.3` | 作者对照包；第 2 轮单次抖动，第 3 轮回落至 `46.3 ms` |
| `author-repo` | `@metal-huang/dsh-workspace-split@0.1.18` | 499.1 KiB | 1513.6 ms | +41.8 ms | +45.9 ms | 52.2 ms (+5.7) | `140.7, 52.2, 47.2` | 作者对照包，Web/SDK 均 0 告警 |
| #16 | `dsh-llm-openai-completions@0.5.0` | 495.2 KiB | 1536.6 ms | +38.7 ms | +47.5 ms | 56.3 ms (+9.8) | `149.1, 56.3, 54.0` | 无前端入口，Web 冷启动增量最小 |
| #9 | `dsh-agent-compare@4.0.0` | 2.04 MiB | 678.0 ms | — | — | — | — | 安装被拒：`engines.dsh` 上限 `0.3.0-rc.2`，与本机 `0.3.0-rc.4` 不匹配 |

全部 20 个成功运行的插件在 3 轮对话中均恰好触发 3 次 Mock-LLM 请求，未出现静默额外模型调用。

## 工具链自查记录

在真实社区 30 包样本上运行本仓工具后，暴露出以下 6 项自身误报或功能短板（后续将在工具包源码中跟进修复）：

1. **`dsh-plugin-publish-check` 误报 `files` 否定模式**：`packages/dsh-plugin-publish-check/src/index.mjs` 未跳过 `!` 开头的排除条目，对 `dsh-agent-compare` 产生 10 条“files 项不存在”误报。
2. **`dsh-plugin-publish-check` 对 `./bin` 过严报错**：将 `./` 开头的 `bin` 路径一律记为 `error` 并提示“npm 发布时会移除该 bin”；实测 4 个用 npm 10.9–11.19 发布的社区包在 registry 中均已自动规范化并保留 bin，应降级为 `warn` 并修正提示。
3. **`dsh-plugin-publish-check` 缺少安全与膨胀检查**：`--pack` 模式执行 `npm pack --dry-run --json` 时未加 `--ignore-scripts`（审计陌生第三方目录存在触发 `prepack`/`prepare` 风险），且尚未检测 `preinstall`/`install`/`postinstall` 生命周期脚本、tarball 内嵌 `node_modules/` 与 `.map` 体积膨胀。
4. **`dsh-plugin-compat` 的 `extractWarnings` 正则误报**：`packages/dsh-plugin-compat/src/capabilities.mjs` 将 `stdout` 与 `stderr` 拼接后用 `/error:/i` 匹配，将 `dsh-windows-mcp` 合法 YAML 配置键 `failOnStartupError: false` 误判为配置告警（本审计脚本已改为仅检查 `stderr` 并单独记录误报项）。
5. **`dsh-plugin-compat` 版本清单滞后**：`dshTestedOn` 仍停留在 `["0.2.2-rc.5", "0.2.3-alpha.2"]`，在当前 `0.3.0-rc.4` 上返回 `WARN`。
6. **`dsh-isolated-env` 清理与并发保护短板**：Windows 下 `rmTreeWithRetry` 遇到子进程句柄短暂 `EBUSY` 时，递归删除会先移除根目录 `.dsh-isolated-env-owner.json`，导致残留目录失去所有权标记；此外直接调用 `createTempHome()` 而不配合 `acquireSlot()` 时，同机并发 `sweep()` 会清理活跃目录（本审计脚本已通过 `acquireSlot({ slots: 0, home })` 规避）。

## 已知局限

- **单插件单次测量与抖动**：阶段 B 对每个插件运行 1 次独立隔离安装、1 次 Web 冷启动、1 次 SDK 冷启动与 3 轮 Mock-LLM 对话。`±5 ms` 范围内的单轮差值落在系统调度噪声内；`dsh-session-recap` 的第 2 轮 `78.9 ms` 推高了 3 值中位数，需更多轮次重复以区分瞬时抖动与稳定开销。
- **版本约束排除**：`dsh-agent-compare@4.0.0` 在 `0.3.0-rc.4` 下因严格的 `engines.dsh` 上限未参与运行时基准，不代表其代码在声明兼容版本下存在故障。
- **未覆盖前端与真实工具执行**：本次仅测量无头 CLI 启动与空对话链路，未包含浏览器 DOM/React 渲染、WebGL/Canvas 资源加载或需要外部凭据的真实 MCP/工具调用。
- **高风险二进制包静态止步**：`dsh-remote` 与 `dsh-ops` 因 tarball 内直接携带平台可执行/DLL 二进制，未自动执行隔离安装。

## 本地复现

在仓库根目录安装依赖后运行（默认通过 `dsh-isolated-env` 创建并自动清理独占临时 `DSH_HOME`，严禁手写清理命令或复用用户主目录）：

```bash
# 仅跑阶段 A 静态打包体检（无需安装 DSH CLI）
node scripts/ecosystem-audit.mjs --static-only --top 30 --out docs/report/data.json

# 完整复现阶段 A + 阶段 B（Windows 桌面版请通过 --dsh-cli 或 DSH_CLI 指定 dsh.cmd）
node scripts/ecosystem-audit.mjs \
  --dsh-cli "D:\Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd" \
  --top 30 --bench-limit 18 --baseline-runs 3 --turn-runs 3 \
  --out docs/report/data.json

# 本地预览交互报告页
npx serve docs/report
```
