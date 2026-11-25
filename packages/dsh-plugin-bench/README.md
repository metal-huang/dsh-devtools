# dsh-plugin-bench

量「插件对一轮的影响」：把一个 e2e 配置跑 N 次，统计 **wall-clock 延迟**（min/mean/p50/p95/max）与通过率；可选 baseline 配置做对比。

```bash
dsh-plugin-bench run --config e2e.config.mjs --runs 5
dsh-plugin-bench run --config with-plugin.config.mjs --baseline without-plugin.config.mjs --runs 5 --json
```

- 通过 `dsh-plugin-e2e`（依赖）逐个 `run`，解析其 `--json` summary 判定 pass/fail，并计时。
- 输出：main 的延迟统计 + 通过数；有 baseline 时给 `delta mean / delta p95`（main − base）。
- `--dry-run` 只校验 config 存在、打印计划，不跑。
- 边界：这是**端到端 wall-clock**（会真实起实例/浏览器）；只看延迟趋势与通过率，不做 CPU 级剖析。
