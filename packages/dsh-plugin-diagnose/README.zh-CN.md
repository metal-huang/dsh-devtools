# dsh-plugin-diagnose

[English](./README.md) | 简体中文

回答「我的 DSH 插件装了，为什么界面上没有」：版本感知 + 文件级检查（依赖声明、安装/悬空链接、`dsh.bundle`、patch 文件、`client.js`），可选接官方 `--dump-config` 补充警告。检查逻辑来自 [`dsh-plugin-compat`](https://www.npmjs.com/package/dsh-plugin-compat)。

> 属于 [**dsh-plugin-toolchain**](https://github.com/metal-huang/dsh-plugin-toolchain) —— 面向 DeepSeek Harness（DSH）插件作者的 13 包测试、隔离运行环境、性能基准与质量门禁工具链。

| 阶段 | 工具包 |
|---|---|
| **脚手架与单测** | [dsh-plugin-scaffold-kit](https://www.npmjs.com/package/dsh-plugin-scaffold-kit) · [dsh-plugin-testkit](https://www.npmjs.com/package/dsh-plugin-testkit) |
| **隔离环境与 E2E** | [dsh-plugin-e2e](https://www.npmjs.com/package/dsh-plugin-e2e) · [dsh-isolated-env](https://www.npmjs.com/package/dsh-isolated-env) · [dsh-llm-mock](https://www.npmjs.com/package/dsh-llm-mock) · [dsh-plugin-ui-actions](https://www.npmjs.com/package/dsh-plugin-ui-actions) · [dsh-session-assert](https://www.npmjs.com/package/dsh-session-assert) |
| **基准与诊断** | [dsh-plugin-bench](https://www.npmjs.com/package/dsh-plugin-bench) · [dsh-plugin-compat](https://www.npmjs.com/package/dsh-plugin-compat) · **dsh-plugin-diagnose**（当前包） · [dsh-plugin-repro](https://www.npmjs.com/package/dsh-plugin-repro) |
| **发布与门禁** | [dsh-plugin-publish-check](https://www.npmjs.com/package/dsh-plugin-publish-check) · [dsh-plugin-gate-kit](https://www.npmjs.com/package/dsh-plugin-gate-kit) |

## 安装

```bash
npm i -D dsh-plugin-diagnose
# 或直接用 npx 跑
npx dsh-plugin-diagnose --profile-dir ~/.dsh/profiles/web
```

- Node `>= 22.15.0`，DSH `>= 0.2.2-rc.5`（见 `package.json` 的 `engines`）。
- 运行时依赖：`dsh-plugin-compat`（所有检查项都由它提供）。

## 快速开始

```bash
npx dsh-plugin-diagnose --profile-dir ~/.dsh/profiles/web --plugin dsh-my-plugin
```

真实输出：

```text
doctor: profile=/home/me/.dsh/profiles/web  plugin=dsh-my-plugin
  ✓ dsh-my-plugin 声明依赖  ^0.1.0
  ✓ dsh-my-plugin 已安装  /home/me/dev/dsh-my-plugin
  ✓ dsh-my-plugin 包版本  dsh-my-plugin@0.1.0
  ✓ dsh-my-plugin dsh.bundle  declared
  ✓ dsh-my-plugin cordis patch  ./cordis.patch.yml
  ✗ dsh-my-plugin client 产物缺失（UI 不显示）   → 在插件目录执行 build

=== 结论: ✗ 1 个问题 ===
```

因为有 1 项 `✗`，退出码是 `1`。按提示（在插件目录跑 `npm run build`）修完再跑，那一行会变成 `✓ … client 产物 client.js  exists`，结论变成 `=== 结论: ✓ 健康 ===`。

查整个 profile（不给 `--plugin`）并接官方 dump：

```bash
npx dsh-plugin-diagnose --profile-dir ~/.dsh/profiles/web --dsh "$DSH_CLI" --dump
```

## 用法

```bash
dsh-plugin-diagnose [--profile-dir <profile目录>] [--plugin <包名>] [--dsh <cli>] [--dump]
dsh-plugin-diagnose --help
```

## 选项

| 选项 | 默认值 | 说明 |
|---|---|---|
| `--profile-dir <目录>` | `process.cwd()` | 要检查的 profile 目录（如 `~/.dsh/profiles/web`）。**必须是真的 DSH profile**，见[注意事项](#注意事项)。 |
| `--plugin <包名>` | profile 的全部 `dependencies` | 只查这一个包，不逐个查已声明依赖。 |
| `--dsh <cli>` | 无 | `dsh` 可执行文件路径。用来打印 DSH 版本（`--version`），配合 `--dump` 时用来跑 `--dump-config`。 |
| `--dump` | 关 | 额外跑官方 `--dump-config`，报告 patch / error 警告。CLI 不存在或命令不可用时会说明原因，并退回「仅文件级检查」——不会因为 dump 失败而报错。 |
| `--help`、`-h` | — | 打印用法，退出 `0`。 |

## 检查项

每一行都来自 `dsh-plugin-compat` 的 `runFileChecks(profileDir, { plugin })`；`✗` 计入问题数，`⚠` 不计入。

| 检查 | 通过条件 | 失败表现 |
|---|---|---|
| 依赖声明 | 包出现在 profile 的 `dependencies` 里 | `✗ … 未在 profile dependencies 声明`，修复提示 `dsh plugin --profile <p> add <name>` |
| 已安装 | `<profile>/node_modules/<name>` 存在 | `✗ … 未安装（node_modules 无此包）`，提示重装该插件 |
| 链接有效 | 该路径 `realpath` 能解析 | `✗ … 符号链接悬空`，提示重建 link / 重新 build+release 后重装 |
| 包清单 | 装好的 `package.json` 能解析 | `✗ … package.json 读不到` |
| 包版本 | 装好的 `package.json` 能解析（包未安装时这一行整体跳过） | — |
| `dsh.bundle` | `dsh.bundle` 已声明 | `⚠ … 无 dsh.bundle`（是库包，或声明形状不对） |
| patch 文件 | `dsh.bundle.patch` 是字符串**且**该文件在包内存在；`patch` 不是字符串时不出这一行 | `✗ … cordis patch 文件缺失`，提示检查 `files` / patch 路径 |
| `client.js` | 仅当包声明了 `dsh.bundle` **且**（`dsh.client` 或 `exports["./client"]`）时检查；产物位于 `exports["./client"]` 声明的路径即通过，否则回退根 `client.js`（声明路径缺失或未声明路径都会回退） | `✗ … client 产物缺失（UI 不显示）`，提示在插件目录执行 build |

没有 `dsh.bundle` 的包完全跳过 `client.js` 检查，所以普通库包不会被误报「缺 client」。

## API

`src/index.mjs` 是一行转发，下列函数全部来自 `dsh-plugin-compat`。

| 导出 | 签名 | 返回 / 行为 |
|---|---|---|
| `runFileChecks` | `(profileDir, { plugin } = {})` | `{ profileDir, plugin, checks, issues, notes }`；每个 check 是 `{ status: 'ok' \| 'warn' \| 'bad', name, detail, fix }`。`bad` 进 `issues`，`warn` 进 `notes`。 |
| `detectVersion` | `(dshCli)` | `{ dshCli, version, ok, firstStderrLine }`。跑 `<cli> --version`，取 stdout 首行。 |
| `runDsh` | `(dshCli, args, { env, cwd } = {})` | `{ status, stdout, stderr, error }`。始终经 shell 启动（Windows 的 `.cmd` 才能跑），超时 120 秒，每个参数都加引号。 |
| `extractWarnings` | `(result)` | `string[]`——stdout+stderr 里匹配 `patch: entry … not found` 或 `error:` 的行。 |

```js
import { runFileChecks } from 'dsh-plugin-diagnose'

const r = runFileChecks('/home/me/.dsh/profiles/web', { plugin: 'dsh-my-plugin' })
if (r.issues.length) process.exitCode = 1
```

## 退出码

| 码 | 何时 |
|---|---|
| `0` | 没有失败项（`✓ 健康`）。只有警告时仍是 `0`。 |
| `1` | 至少一个 `✗`，**或** `--profile-dir` 不是 profile 目录。 |
| `2` | 用法错误：未知参数、参数缺值、多余位置参数。 |

## 注意事项

- **它拒绝在非 profile 目录上跑。** `--profile-dir` 必须含 `package.json`，且其中 `dsh.profile` 字段有值。否则直接 `这不是 profile 目录（…）` 并退出 `1`——**不会**把普通 Node 项目假报成「健康」。默认值是当前目录，所以在插件仓库里直接跑就是这种失败，这是设计如此。
- **不支持 `--opt=value` 写法。** `--profile-dir=..` 会被当成未知参数（退出 `2`），要写 `--profile-dir ..`。
- **不接受位置参数。** 多写一个裸参数（如 `extra`）退出 `2`。
- **警告不影响结论。** 没有 `dsh.bundle` 的包打印 `⚠`，结论仍是 `✓ 健康  ⚠ 1`，退出 `0`。
- **`--dump` 需要 `--dsh`。** 不给会打印 `⚠ 未提供 --dsh，跳过 dump`；CLI 存在但 `--dump-config` 失败时会注明原因，文件级检查结论照旧有效。
- **它不启动 DSH。** 唯一的外部调用是 `--version` / `--dump-config`。运行期问题（插件加载即抛错、slot 根本没渲染）不在范围内，用 `dsh-plugin-e2e` 查。
- **控制台输出是中文。** 检查名与修复提示都是中文；要机器可读结果请直接调 `runFileChecks`，或解析 `✓ ⚠ ✗` 前缀加退出码。

## License

MIT
