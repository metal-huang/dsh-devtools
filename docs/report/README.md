# DSH 热门插件体检报告：安全、体积与速度实测

对 DeepSeek Harness（DSH）插件市场近 30 天下载量最高的 30 个社区插件（外加 3 个维护者对照插件）做两项实测：一是不安装就检查包内是否夹带可执行程序或隐藏安装脚本；二是在独立云端主机里实际安装并重复跑 20 次打开 + 30 轮对话，测试装上后会不会变慢。交互图表版见 [index.html](./index.html)，完整原始数据见 [data.json](./data.json)。

## 主要结论

1. **安装包安全与纯度（热门前 30）**：**2 个插件**在安装包里直接夹带了原生可执行程序（`dsh-remote` 1 个、`dsh-ops` 49 个，其中 `dsh-remote` 还打入了整套 `node_modules/`，且下游依赖 `ssh2`、`cpu-features` 带安装脚本），安全起见均未自动安装。其余 28 个以常规 JS/资源文件为主（其中 5 个带辅助脚本文件，1 个 `dsh-union-search` 缺少命令行文件头声明）。
2. **打开速度影响（17 个参测热门插件）**：空载 DSH 在云端主机上打开约 **4.1 秒**。**6 个插件明显拖慢打开速度（多等 +1.19 秒 至 +2.02 秒）**：`dsh-skillpie`（+2.02 秒）、`dsh-tokenbank`（+1.72 秒）、`billion-context`（+1.47 秒）、`dsh-windows-mcp`（+1.41 秒）、`dsh-prime-memory`（+1.32 秒）、`dsh-context`（+1.19 秒）。其余 11 个插件与不装插件差别不大。
3. **聊天每轮速度（连续 30 轮模拟对话）**：绝大多数插件聊天过程几乎无感；只有 **3 个插件**在每轮都会稳定增加耗时（不含真实大模型生成时间）：`billion-context`（+65 ms）、`dsh-llm-openai-completions`（+40 ms）、`dsh-context`（+27 ms）。
4. **安装包大不等于运行慢**：参测体积最大的 `dsh-pet`（77.2 MB，主要为字体和桌宠视频）仅拖慢首次下载安装，打开速度影响 +306 ms，聊天几乎无感。

## 装前自查与插件作者工具

- **DSH 普通用户（装前不安装、不执行代码验包）**：

```bash
npx dsh-plugin-publish-check audit <插件包名> --deps-tree
```

- **DSH 插件作者（初始化发版自检 / 隔离测试工作区）**：

```bash
npx dsh-plugin-toolchain init --dir . --profile minimal
```

## 实测速度清单（按打开速度影响排序）

表中数值均为 20 轮随机交替启动 / 30 轮稳态对话相对空载基线的配对中位差值；「明显变慢」表示超出 2 倍基线波动范围（IQR），其余记为「影响不大 / 几乎无感」。

| 排名 | 插件 | 体积 | 打开速度影响 | 聊天每轮影响 | 备注 |
| --- | --- | ---: | ---: | ---: | --- |
| #6 | `dsh-skillpie` | 1.9 MB | **+2.02 秒**（明显变慢） | 几乎无感（-8 ms） | 运行正常 |
| #4 | `dsh-tokenbank` | 1.5 MB | **+1.72 秒**（明显变慢） | 几乎无感（-3 ms） | 运行正常 |
| #2 | `billion-context` | 9.8 MB | **+1.47 秒**（明显变慢） | **+65 ms**（明显变慢） | SDK 模式有 4 条配置提示 |
| #5 | `dsh-windows-mcp` | 408 KB | **+1.41 秒**（明显变慢） | 几乎无感（+20 ms） | 运行正常 |
| #17 | `dsh-prime-memory` | 15.5 MB | **+1.32 秒**（明显变慢） | 几乎无感（+2 ms） | 运行正常 |
| #7 | `dsh-context` | 1.6 MB | **+1.19 秒**（明显变慢） | **+27 ms**（明显变慢） | 运行正常 |
| #15 | `dsh-union-search` | 984 KB | 影响不大（+961 ms） | 几乎无感（-1 ms） | 运行正常 |
| #1 | `dsh-mobile-plugin` | 9.5 MB | 影响不大（+680 ms） | 几乎无感（-3 ms） | 运行正常 |
| #11 | `dsh-browser-cdp` | 4.6 MB | 影响不大（+674 ms） | 几乎无感（-6 ms） | 运行正常 |
| #19 | `dsh-connect-workbuddy` | 6.2 MB | 影响不大（+496 ms） | 几乎无感（+8 ms） | 运行正常 |
| #3 | `dshmarket` | 4.2 MB | 影响不大（+454 ms） | 几乎无感（-4 ms） | 运行正常 |
| #10 | `dsh-better-sidebar` | 22.6 MB | 影响不大（+369 ms） | 几乎无感（+13 ms） | 大体积静态资源包 |
| #18 | `dsh-perm-gate` | 3.2 MB | 影响不大（+340 ms） | 几乎无感（+2 ms） | 运行正常 |
| #14 | `dsh-cost-meter` | 10.1 MB | 影响不大（+324 ms） | 几乎无感（+6 ms） | 运行正常 |
| #12 | `dsh-pet` | 77.2 MB | 影响不大（+306 ms） | 几乎无感（-6 ms） | 大体积静态资源包 |
| 对照 | `dsh-prompt-wit` | 133 KB | 影响不大（+183 ms） | 几乎无感（+4 ms） | 维护者对照包 |
| #16 | `dsh-llm-openai-completions` | 495 KB | 影响不大（+155 ms） | **+40 ms**（明显变慢） | 运行正常 |
| 对照 | `@metal-huang/dsh-workspace-split` | 499 KB | 影响不大（+143 ms） | 几乎无感（-5 ms） | 维护者对照包 |
| 对照 | `dsh-session-recap` | 184 KB | 影响不大（+88 ms） | 几乎无感（+1 ms） | 维护者对照包 |
| #13 | `dsh-windows-parallel-mcp` | 4.5 MB | 影响不大（+68 ms） | 几乎无感（+5 ms） | 运行正常 |
| #9 | `dsh-agent-compare` | 2.0 MB | 版本不兼容 | — | 仅声明兼容 `>=0.2.1-rc.3 <0.3.0-0 || =0.3.0-rc.1 || =0.3.0-rc.2`，被当前 DSH 拒绝安装 |

全部 20 个跑通对话的插件在 39 轮（含 9 轮冷预热 + 30 轮正式统计）中均恰好发出 39 次模拟模型请求，未发现静默额外请求。

## 测试环境、体检范围与局限

- **当前安全体检到底查什么、不查什么**：当前离线体检属于「安装包开箱验货」，纯静态、不装包、不执行对方代码，覆盖 4 项：① 按文件头魔数识别原生可执行程序（PE/ELF/Mach-O，无后缀也可识别）；② 识别系统脚本（`.ps1/.bat/.cmd/.sh` 等）；③ 检查顶层与传递依赖树的 `preinstall/install/postinstall` 自动安装钩子；④ 检查误打入的 `node_modules/`、`.map` 与打包缺漏。**不含** JS 业务代码静态安全审计，也**不含**运行期网络抓包或系统调用沙箱监控。
- **云端独占环境**：Google Colab 一次性虚拟机（`linux 6.6.159+ (x64)`，`Intel(R) Xeon(R) CPU @ 2.20GHz`，2 vCPU，Node `v24.24.0`，DSH `0.3.0-rc.4`），避开本机并发软件干扰；测试起止主机负载 `loadavg` 为 `2.29, 1.01, 0.53` → `2.87, 2.75, 2.6`。
- **目录隔离与安全边界**：每个插件由 `dsh-isolated-env` 分配独立临时 `DSH_HOME` / `PNPM_HOME` 并在测后自动清理，防止污染宿主配置；该层属于进程目录隔离，不替代操作系统或硬件安全沙箱，因此检出原生二进制的 `dsh-remote` 与 `dsh-ops` 未进入自动安装阶段。
- **空载基线与统计门限**：Web 冷启动中位数 `4065.8 ms`（均值 `4560.3 ms`、IQR `543.7 ms`、门限 `±1087.4 ms`）；SDK 启动中位数 `2703.5 ms`；稳态单轮对话中位数 `111.8 ms`（IQR `13.2 ms`、门限 `±26.4 ms`）。
- **测量范围**：仅测量无头 CLI 启动与本地模拟模型文本轮次，不包含桌面端前端渲染或需真实密钥的外部工具调用。
- **目录快照与采样时间**：取自 `awesome-dsh-plugin.com/plugins.json`（2026-12-17，共 8,600 个 npm 插件），采样时间 `2026-12-18T15:50:12.747Z`。

## 本地复现

```bash
# 仅运行离线安全体检（无需安装 DSH）
node scripts/ecosystem-audit.mjs --static-only --top 30 --out docs/report/data.json

# 完整复现 20 轮启动 + 30 轮稳态对话（需 Node 24+ 与 DSH CLI）
node scripts/ecosystem-audit.mjs --top 30 --bench-limit 18 --boot-rounds 20 --warmup-turns 3 --turn-runs 30 --turn-blocks 3 --out docs/report/data.json

# 本地预览交互报告页
npx serve docs/report
```
