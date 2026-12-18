# dsh-plugin-bench

[English](./README.md) | 简体中文

量「插件对一轮的代价」：把一个 `e2e` 配置跑 N 次，统计 **wall-clock 延迟**（min / mean / p50 / p95 / max）与通过率，可选与 baseline 配置做对比。

> 属于 [**dsh-plugin-toolchain**](https://github.com/metal-huang/dsh-plugin-toolchain) —— 面向 DeepSeek Harness（DSH）插件作者的 13 包测试、隔离运行环境、性能基准与质量门禁工具链。

| 阶段 | 工具包 |
|---|---|
| **脚手架与单测** | [dsh-plugin-scaffold-kit](https://www.npmjs.com/package/dsh-plugin-scaffold-kit) · [dsh-plugin-testkit](https://www.npmjs.com/package/dsh-plugin-testkit) |
| **隔离环境与 E2E** | [dsh-plugin-e2e](https://www.npmjs.com/package/dsh-plugin-e2e) · [dsh-isolated-env](https://www.npmjs.com/package/dsh-isolated-env) · [dsh-llm-mock](https://www.npmjs.com/package/dsh-llm-mock) · [dsh-plugin-ui-actions](https://www.npmjs.com/package/dsh-plugin-ui-actions) · [dsh-session-assert](https://www.npmjs.com/package/dsh-session-assert) |
| **基准与诊断** | **dsh-plugin-bench**（当前包） · [dsh-plugin-compat](https://www.npmjs.com/package/dsh-plugin-compat) · [dsh-plugin-diagnose](https://www.npmjs.com/package/dsh-plugin-diagnose) · [dsh-plugin-repro](https://www.npmjs.com/package/dsh-plugin-repro) |
| **发布与门禁** | [dsh-plugin-publish-check](https://www.npmjs.com/package/dsh-plugin-publish-check) · [dsh-plugin-gate-kit](https://www.npmjs.com/package/dsh-plugin-gate-kit) |

## 安装

```bash
npm i -D dsh-plugin-bench
```

`dsh-plugin-e2e` 是硬依赖，必须能被解析——bench 通过 `require.resolve('dsh-plugin-e2e')` 定位它，再拉起 `bin/dsh-plugin-e2e.mjs`。解析不到会直接报 `无法解析 dsh-plugin-e2e（是否已安装？）`。

## 快速开始

```bash
# 单配置跑一次
npx dsh-plugin-bench run --config e2e.config.mjs

# 跑 5 次，JSON 输出给 CI 用
npx dsh-plugin-bench run --config e2e.config.mjs --runs 5 --json

# 带插件 vs 不带插件，各跑 5 次
npx dsh-plugin-bench run --config with-plugin.config.mjs \
  --baseline without-plugin.config.mjs --runs 5

# 只校验路径，不真跑
npx dsh-plugin-bench run --config e2e.config.mjs --dry-run
```

纯文本输出：

```text
bench: /abs/path/with-plugin.config.mjs
  main: runs=5 pass=5 fail=0  min=8123 mean=8410.6 p50=8300 p95=9012 max=9012 ms
  base: runs=5 pass=5 fail=0  min=7901 mean=8204.2 p50=8100 p95=8801 max=8801 ms
  delta: mean=206.4 ms, p95=211 ms（main - base）
```

`delta` 恒为 `main - baseline`：正数表示主配置更慢。

## 用法 / API

### CLI

| 命令 | 作用 |
|---|---|
| `run --config <file>` | 跑给定 e2e 配置。`run` 是默认子命令，所以只写 `--config …` 也行 |

### 选项

| 选项 | 默认值 | 含义 |
|---|---|---|
| `--config <file>` | `e2e.config.mjs` | 要压测的 e2e 配置。相对 `cwd` 解析；不存在则退出 `1` |
| `--runs <N>` | `1` | 每个配置跑几次。**必须是正整数**——`0`、`-1`、`2.5`、非数字一律退出 `2` |
| `--baseline <file>` | — | 用来对比的第二个配置。存在性会提前校验（`--dry-run` 也校验），缺失退出 `1` |
| `--json` | 关 | 打印完整结果对象，而不是每配置一行的摘要 |
| `--dry-run` | 关 | 校验 `--config` / `--baseline` / `--runs`，打印计划后退出 `0`，不真跑 |
| `--help`、`-h` | — | 打印用法并退出 `0` |

`--runs 5` 与 `--runs=5` 两种写法都支持。

### 退出码

| 码 | 含义 |
|---|---|
| `0` | 全部通过（main，以及给了 baseline 时的 baseline） |
| `1` | 至少一次运行失败；或 config/baseline 不存在；或 `runBench` 抛错 |
| `2` | 用法错误：未知子命令、多余位置参数、未知选项、选项缺值、`--runs` 非法 |

### 编程接口

```js
import { runBench } from 'dsh-plugin-bench'

const r = runBench({ config: 'e2e.config.mjs', runs: 5, baseline: 'base.config.mjs' })
```

| 导出 | 签名 | 返回 |
|---|---|---|
| `runBench` | `runBench({ config, runs = 1, baseline = null, timeoutMs = 300000 })` | 见下 |

返回结构：

| 字段 | 含义 |
|---|---|
| `config` | 主配置的绝对路径 |
| `runs` | 请求的运行次数 |
| `main` | 主配置的 `{ config, runs, pass, fail, stats, results }` |
| `baseline` | 同结构，另加 `deltaMeanMs` / `deltaP95Ms`；没给 baseline 时为 `null` |
| `e2eBin` | 解析到的 `dsh-plugin-e2e` bin 绝对路径 |
| `stats` | `{ runs, minMs, meanMs, p50Ms, p95Ms, maxMs }`——`meanMs` 保留 1 位小数，百分位用最近秩法 |
| `results` | 每次运行的明细：`{ ms, exitCode, failed, lane }` |

`timeoutMs` 是**单次** e2e 运行的超时（默认 5 分钟），**没有**对应的 CLI 参数——要改只能走 API。

## 一次运行怎么算通过

每次迭代都 spawn `node <e2eBin> run --config <cfg> --json`，并对整个子进程计时。一次运行算 **pass** 必须同时满足：

1. 从 stdout **末尾往前**扫，第一个既以 `{` 开头又以 `}` 结尾的行能被 JSON 解析，且其 `failed` 字段是**布尔值**；
2. 该 `failed` 为 `false`，**且**子进程退出码为 `0`。

拿不到 summary 或解析失败，一律**不算通过**——"没有结果"绝不能被读成"通过"。所以超时或崩溃的 e2e 进程仍会如实计入 `fail`。

## 注意事项

- 这是**端到端 wall-clock**：真起实例（`browser` 通道还会起浏览器），数字里含进程启动、页面加载与收尾。适合看趋势和回归对比，不做 CPU 级剖析。
- `--baseline` 会让工作量翻倍：baseline 配置同样跑 `--runs` 次，总运行次数是 `2 × runs`。
- baseline 的失败也计入退出码，所以坏掉的 baseline 无法悄悄"证明"优化生效。
- 要求 **Node >= 22.15.0**（继承自 `dsh-plugin-e2e`）。
- 百分位按排序样本用最近秩法算，所以 **`runs < 20` 时 p95 就等于 max**（`runs < 2` 时 p50 也等于 max）。小样本的 p95 只能读作「最慢的那一次」，不是尾部估计。

## License

MIT
