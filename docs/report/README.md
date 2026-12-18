# DSH 热门插件离线安全体检与云端延迟实测报告

本报告基于 `dsh-plugin-toolchain` 对 `awesome-dsh-plugin` 公开目录中 30 天下载量前 30 的 npm 社区插件及 3 个作者对照包执行两阶段实测：阶段 A 在零安装、零代码执行前提下检查包内二进制魔数夹带、脚本型可执行文件、安装钩子与传递依赖风险；阶段 B 在独占空闲的 Google Colab Linux 虚拟机中，以随机区组交替抽样方式测量多轮冷启动与稳态对话延迟。完整机器可读数据见 [data.json](./data.json)，交互式图表与筛选页面见 [index.html](./index.html)。

## 摘要

- **样本规模**：社区 Top 30（取自 `awesome-dsh-plugin.com/plugins.json` 2026-12-17 快照的 8,600 个 npm 已发布插件，总收录 16,186 条，按 30 天合并下载量降序去重），另按相同脚本与口径纳入 3 个作者对照包（`@metal-huang/dsh-workspace-split`、`dsh-prompt-wit`、`dsh-session-recap`）。
- **离线安全与打包纯度（社区 Top 30）**：30/30 声明 `dsh.bundle`，27/30 声明前端入口；综合结论为 **7 通过 / 22 含提醒 / 1 阻断缺陷**（阻断项：`dsh-union-search`）。检出 tarball 内嵌平台原生二进制 2 包（`dsh-remote` 1 个、`dsh-ops` 49 个；其中 1 包内含无/非常规扩展名二进制，由文件头魔数识别）、脚本型可执行文件 7 包、WASM 模块 0 包；顶层 `preinstall/install/postinstall` 为 0/30，静态传递依赖树中检出安装钩子 **1/30** 包（`dsh-remote`）。
- **体积与冗余（社区 Top 30）**：解压体积中位数 3.20 MiB（最小 408.1 KiB，最大 134.69 MiB）；9/30 为零运行时依赖；1 个包将 `node_modules/` 直接打入 tarball，3 个包残留 `.map` 源码映射。
- **云端独占基线（DSH `0.3.0-rc.4`，20 轮启动 + 30 轮稳态对话）**：空载 Web 冷启动 `p50 = 4065.8 ms`（均值 `4560.3 ms`、10% 截尾均值 `4314.6 ms`、IQR `543.7 ms`）；空载 SDK 启动 `p50 = 2703.5 ms`（均值 `2900.3 ms`、IQR `478.1 ms`）；丢弃每组前 3 轮预热后的 30 轮稳态 Mock-LLM 对话 `p50 = 111.8 ms`（均值 `117.8 ms`、IQR `13.2 ms`）。
- **启动与稳态对话增量（17 个运行成功的社区包）**：Web 冷启动配对中位增量中位数 `+674.2 ms`（范围 `+67.8 ms` 至 `+2016.4 ms`，其中 6/17 个超过统计噪声门限）；SDK 启动配对中位增量中位数 `+343.1 ms`；稳态单轮 Mock-LLM 延迟配对中位增量中位数 `+2.1 ms`（3/17 个显著慢于基线：`billion-context` +64.6 ms、`dsh-context` +26.8 ms、`dsh-llm-openai-completions` +40.1 ms）。

## 按角色查阅

- **DSH 普通用户**：安装社区插件前，优先查看下表的「安全信号」「传递依赖钩子」与「Web 启动增量（显著性）」。可在本地零安装、零代码执行复查任意 npm 包：

```bash
npx dsh-plugin-publish-check audit <npm包名> --deps-tree
```

- **DSH 插件作者**：发版前自检包体纯度与协议完整性，或安装统一插件 `dsh-plugin-toolchain`（原生 Skill + 5 个只读体检工具 + 分档初始化 `init --profile minimal|e2e`）：

```bash
npx dsh-plugin-toolchain init --dir . --profile minimal
```

## 测试环境、隔离边界与实验设计

| 项目 | 实测值 |
| --- | --- |
| 运行平台 | Google Colab 一次性独占虚拟机（`linux 6.6.159+ (x64)`） |
| CPU | `Intel(R) Xeon(R) CPU @ 2.20GHz`（2 vCPU） |
| Node.js | `v24.24.0` |
| DSH CLI | `0.3.0-rc.4`（compat 判定 `OK`，`ELECTRON_RUN_AS_NODE=1` 无头模式） |
| 采样设计 | 随机区组交替抽样（`randomized-block-interleaved`）：20 轮交替冷启动（Web + SDK），3 个区组共 30 轮稳态对话（每组先丢弃 3 轮预热） |
| 主机负载 (1m/5m/15m loadavg) | `2.29, 1.01, 0.53` → `2.87, 2.75, 2.6` |
| 插件目录快照 | `awesome-dsh-plugin.com/plugins.json`（更新日期 `2026-12-17`，16,186 条总收录 / 8,600 条 npm 包） |
| 采样时间 | `2026-12-18T15:50:12.747Z` |
| 模型通道 | `dsh-llm-mock` 本地回环 OpenAI 兼容服务端（零外部 API 调用） |
| 状态隔离 | 每个受测实例由 `dsh-isolated-env` 分配独立临时 `DSH_HOME` / `PNPM_HOME` / XDG 目录并在测后自动清理；该层负责进程目录状态隔离，与云端一次性虚拟机共同隔离本机并发负载 |

**阶段 B 筛选规则**：从社区 Top 30 中排除阶段 A 检出高风险二进制或安装钩子的 2 个包（`#8 dsh-remote`、`#27 dsh-ops`），按 30 天下载量顺选前 18 个社区包，另纳入 3 个作者对照包，共 21 个包参与云端基准。

## 阶段 A：Top 30 离线安全与打包纯度要点

- **原生二进制与脚本夹带**：魔数扫描检出 2 个社区包直接携带平台可执行/动态库二进制（`dsh-remote` 1 个、`dsh-ops` 49 个）；脚本型可执行文件 7 包（`dsh-mobile-plugin`、`dsh-remote`、`dsh-better-sidebar`、`dsh-browser-cdp`、`dsh-windows-parallel-mcp`、`@liustack/modlens`、`dsh-ops`）；WASM 模块 0 包（无）。
- **自身与传递依赖安装钩子**：顶层 `package.json` 声明 `preinstall/install/postinstall` 的社区包为 0 个；经 npm packument 静态遍历传递依赖树，1 个社区包的下游依赖存在安装脚本（`dsh-remote` (ssh2@1.17.0, cpu-features@0.0.10)）。
- **包体积分化**：最大 5 个社区包为 `dsh-ops`（134.69 MiB）、`dsh-pet`（77.23 MiB）、`dsh-better-sidebar`（22.58 MiB）、`dsh-prime-memory`（15.53 MiB）、`dsh-context-compression-improved`（13.40 MiB）；最小 5 个社区包在 408.1 KiB – 1.47 MiB 区间。
- **冗余产物与作者对照**：1 个社区包打入 `node_modules/`（`dsh-remote`），3 个包残留 `.map`（`dsh-perm-gate`、`dsh-thinking-levels`、`dsh-cheso-design`）。3 个作者对照包（`@metal-huang/dsh-workspace-split` 499.1 KiB、`dsh-prompt-wit` 133.4 KiB、`dsh-session-recap` 184.2 KiB）均为零运行时依赖，离线体检与安全扫描零阻断、零告警。

## 阶段 B：DSH 0.3.0-rc.4 云端隔离运行时基准（20 轮启动 / 30 轮稳态对话）

显著性判定规则：配对中位差值绝对值大于 `max(2 × 基线 IQR, 噪声下限)`（冷启动下限 `15 ms`，单轮对话下限 `10 ms`）记为「显著」，否则记为「噪声内」。

| 排名 | npm 包（版本） | 解压体积 | 安装耗时 | Web 启动增量 p50（均值 / 显著性） | SDK 启动增量 p50（均值） | 30 轮稳态单轮增量 p50（均值 / 显著性） | 备注 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| #6 | `dsh-skillpie@2.3.2` | 1.93 MiB | 3548.4 ms | +2016.4 ms（+1811.2 ms / 显著） | +1198.7 ms（+1562.8 ms） | -7.7 ms（-1.7 ms / 噪声内） | Web/SDK 0 告警 |
| #4 | `dsh-tokenbank@0.3.27` | 1.47 MiB | 2815.4 ms | +1717.7 ms（+1790.3 ms / 显著） | +1288.7 ms（+1478.6 ms） | -2.6 ms（-0.1 ms / 噪声内） | Web/SDK 0 告警 |
| #2 | `billion-context@0.1.219` | 9.80 MiB | 10879.0 ms | +1469.2 ms（+1378.9 ms / 显著） | +1060.4 ms（+1245.9 ms） | +64.6 ms（+78.7 ms / 显著） | SDK告警 4 |
| #5 | `dsh-windows-mcp@0.2.24` | 408.1 KiB | 4313.0 ms | +1410.9 ms（+1695.2 ms / 显著） | +1224.3 ms（+1332.9 ms） | +20.2 ms（+15.4 ms / 噪声内） | Web/SDK 0 告警 |
| #17 | `dsh-prime-memory@0.34.0` | 15.53 MiB | 3749.0 ms | +1322.7 ms（+1122.7 ms / 显著） | +350.0 ms（+612.6 ms） | +2.1 ms（+5.5 ms / 噪声内） | Web/SDK 0 告警 |
| #7 | `dsh-context@0.97.0` | 1.63 MiB | 3683.0 ms | +1194.2 ms（+919.8 ms / 显著） | +267.3 ms（+540.9 ms） | +26.8 ms（+32.7 ms / 显著） | Web/SDK 0 告警 |
| #15 | `dsh-union-search@0.41.83` | 983.9 KiB | 3655.9 ms | +961.3 ms（+976.5 ms / 噪声内） | +452.1 ms（+696.7 ms） | -1.0 ms（+7.9 ms / 噪声内） | Web/SDK 0 告警 |
| #1 | `dsh-mobile-plugin@0.5.202` | 9.47 MiB | 4509.9 ms | +679.9 ms（+827.4 ms / 噪声内） | +343.1 ms（+401.9 ms） | -2.8 ms（+10.2 ms / 噪声内） | Web/SDK 0 告警 |
| #11 | `dsh-browser-cdp@1.33.0` | 4.57 MiB | 2994.3 ms | +674.2 ms（+936.1 ms / 噪声内） | +603.3 ms（+765.6 ms） | -5.8 ms（-3.0 ms / 噪声内） | Web/SDK 0 告警 |
| #19 | `dsh-connect-workbuddy@5.41.0` | 6.20 MiB | 3133.2 ms | +496.4 ms（+711.9 ms / 噪声内） | +294.1 ms（+448.3 ms） | +8.4 ms（+18.5 ms / 噪声内） | Web/SDK 0 告警 |
| #3 | `dshmarket@1.88.4` | 4.22 MiB | 4470.1 ms | +454.2 ms（+597.3 ms / 噪声内） | +218.6 ms（+419.5 ms） | -4.3 ms（-3.9 ms / 噪声内） | Web/SDK 0 告警 |
| #10 | `dsh-better-sidebar@0.35.1` | 22.58 MiB | 3118.9 ms | +369.2 ms（+279.6 ms / 噪声内） | +59.1 ms（+181.8 ms） | +13.1 ms（+27.5 ms / 噪声内） | Web/SDK 0 告警 |
| #18 | `dsh-perm-gate@5.10.84` | 3.20 MiB | 3040.8 ms | +340.2 ms（+675.2 ms / 噪声内） | +115.3 ms（+271.9 ms） | +1.8 ms（+4.9 ms / 噪声内） | Web/SDK 0 告警 |
| #14 | `dsh-cost-meter@1.9.120` | 10.13 MiB | 4074.0 ms | +324.0 ms（+674.5 ms / 噪声内） | +454.4 ms（+604.0 ms） | +5.9 ms（+14.5 ms / 噪声内） | Web/SDK 0 告警 |
| #12 | `dsh-pet@0.4.14` | 77.23 MiB | 8579.1 ms | +305.9 ms（+333.0 ms / 噪声内） | +32.3 ms（+149.1 ms） | -5.8 ms（-5.7 ms / 噪声内） | Web/SDK 0 告警 |
| 作者对照 | `dsh-prompt-wit@0.4.4` | 133.4 KiB | 2592.9 ms | +183.1 ms（+63.7 ms / 噪声内） | +45.0 ms（+218.6 ms） | +3.7 ms（+4.3 ms / 噪声内） | 作者对照 |
| #16 | `dsh-llm-openai-completions@0.5.0` | 495.2 KiB | 3042.8 ms | +154.8 ms（+128.8 ms / 噪声内） | +173.2 ms（+320.0 ms） | +40.1 ms（+39.7 ms / 显著） | Web/SDK 0 告警 |
| 作者对照 | `@metal-huang/dsh-workspace-split@0.1.18` | 499.1 KiB | 2927.2 ms | +143.2 ms（+107.6 ms / 噪声内） | +390.4 ms（+372.5 ms） | -5.2 ms（-8.7 ms / 噪声内） | 作者对照 |
| 作者对照 | `dsh-session-recap@0.1.1` | 184.2 KiB | 2584.6 ms | +88.2 ms（+141.2 ms / 噪声内） | +25.5 ms（+147.5 ms） | +1.4 ms（+0.9 ms / 噪声内） | 作者对照 |
| #13 | `dsh-windows-parallel-mcp@0.39.0` | 4.53 MiB | 3475.0 ms | +67.8 ms（+454.9 ms / 噪声内） | +62.7 ms（+219.5 ms） | +5.4 ms（+6.1 ms / 噪声内） | Web/SDK 0 告警 |
| #9 | `dsh-agent-compare@4.0.0` | 2.04 MiB | 1221.6 ms | — | — | — | 版本守卫拒绝（engines.dsh: `>=0.2.1-rc.3 <0.3.0-0 || =0.3.0-rc.1 || =0.3.0-rc.2`） |

全部 20 个跑通稳态对话的插件均恰好触发 39 次 Mock-LLM 请求（含 3 组 × 3 轮预热 + 30 轮实测），未出现静默额外模型调用。

未完成安装的样本：`dsh-agent-compare@4.0.0`（声明 `engines.dsh: >=0.2.1-rc.3 <0.3.0-0 || =0.3.0-rc.1 || =0.3.0-rc.2`，被 DSH `0.3.0-rc.4` 版本守卫拒绝）。

## 工具链自查与本版修复记录

首次生态扫描暴露的 6 项工具链自身短板已在本版全部修复并补齐自动化回归测试：

1. `dsh-plugin-publish-check` 跳过 `package.json#files` 中 `!` 开头的排除模式，消除对 `dsh-agent-compare` 的 10 条误报。
2. `dsh-plugin-publish-check` 将 `./bin` 路径前缀降级为 `warn`，与现代 npm 自动规范化行为对齐，保留缺失 shebang 等真实阻断 `error`。
3. `dsh-plugin-publish-check` 为 `--pack` 追加 `--ignore-scripts`，并新增零执行离线安全验包命令 `audit`（PE/ELF/Mach-O/WASM 魔数、脚本可执行文件、顶层及传递依赖安装钩子、`node_modules/` 与 `.map`）。
4. `dsh-plugin-compat` 的 `extractWarnings` 改为仅匹配 `stderr`，消除将合法 YAML 配置键 `failOnStartupError: false` 误判为告警的问题。
5. `dsh-plugin-compat` 的 `dshTestedOn` 更新至包含 `0.3.0-rc.4`。
6. `dsh-isolated-env` 修复清理遇 `EBUSY`/根目录删除失败时的 owner marker 保护与活 PID 防护；`dsh-plugin-bench` 新增交替配对执行、均值/截尾均值/IQR/标准差及主机 `loadavg` 采集。

## 已知局限

- **无头 CLI 范围**：阶段 B 仅测量无头 CLI 冷启动与本地 Mock-LLM 文本回环轮次，不含浏览器端 React 渲染、WebGL/Canvas 资源加载或需外部凭据的真实 MCP/工具调用。
- **云端虚拟化残余波动**：Google Colab 属于共享宿主机上的独占虚拟机，残余调度抖动通过 20 轮/30 轮随机区组配对、IQR 显著性门限与每轮 `loadavg` 记录量化控制。
- **高风险包静态止步**：阶段 A 检出 tarball 内嵌原生二进制或高风险安装钩子的社区包未进入自动安装阶段。
- **版本上限拒绝**：声明 `engines.dsh` 上限低于当前 DSH 版本的插件在安装时被版本守卫拒绝，不代表其在兼容版本存在功能缺陷。

## 本地复现

全部脚本均通过 `dsh-isolated-env` 创建并自动回收独占临时目录，不触碰用户真实主目录：

```bash
# 仅运行阶段 A 离线安全与打包体检（无需安装 DSH CLI）
node scripts/ecosystem-audit.mjs --static-only --top 30 --out docs/report/data.json

# 完整复现 20 轮交替冷启动 + 30 轮稳态对话基准（需 Node 24+ 与 DSH CLI）
node scripts/ecosystem-audit.mjs \
  --top 30 --bench-limit 18 --boot-rounds 20 --warmup-turns 3 --turn-runs 30 --turn-blocks 3 \
  --out docs/report/data.json

# 本地预览交互报告页
npx serve docs/report
```
