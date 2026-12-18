# dsh-plugin-repro

[English](./README.md) | 简体中文

为 DSH 插件 bug 报告收集一份**复现包**——版本、环境（脱敏）、插件 `package.json`、profile 诊断、可选 e2e 日志——装进一个文件夹，直接附到 issue。

> 属于 [**dsh-plugin-toolchain**](https://github.com/metal-huang/dsh-plugin-toolchain) —— 面向 DeepSeek Harness（DSH）插件作者的 13 包测试、隔离运行环境、性能基准与质量门禁工具链。

| 阶段 | 工具包 |
|---|---|
| **脚手架与单测** | [dsh-plugin-scaffold-kit](https://www.npmjs.com/package/dsh-plugin-scaffold-kit) · [dsh-plugin-testkit](https://www.npmjs.com/package/dsh-plugin-testkit) |
| **隔离环境与 E2E** | [dsh-plugin-e2e](https://www.npmjs.com/package/dsh-plugin-e2e) · [dsh-isolated-env](https://www.npmjs.com/package/dsh-isolated-env) · [dsh-llm-mock](https://www.npmjs.com/package/dsh-llm-mock) · [dsh-plugin-ui-actions](https://www.npmjs.com/package/dsh-plugin-ui-actions) · [dsh-session-assert](https://www.npmjs.com/package/dsh-session-assert) |
| **基准与诊断** | [dsh-plugin-bench](https://www.npmjs.com/package/dsh-plugin-bench) · [dsh-plugin-compat](https://www.npmjs.com/package/dsh-plugin-compat) · [dsh-plugin-diagnose](https://www.npmjs.com/package/dsh-plugin-diagnose) · **dsh-plugin-repro**（当前包） |
| **发布与门禁** | [dsh-plugin-publish-check](https://www.npmjs.com/package/dsh-plugin-publish-check) · [dsh-plugin-gate-kit](https://www.npmjs.com/package/dsh-plugin-gate-kit) |

## 安装

```bash
npm i -D dsh-plugin-repro
# 或直接用 npx 跑
npx dsh-plugin-repro collect --out ./repro
```

- Node `>= 22.15.0`，DSH `>= 0.2.2-rc.5`（见 `package.json` 的 `engines`）。
- 运行时依赖：`dsh-plugin-compat`（版本探测 + `runFileChecks`）。
- 想采到 `gitHead` 需要 `PATH` 里有 `git`（可选，没有只记录说明，不报错）。

## 快速开始

```bash
npx dsh-plugin-repro collect \
  --plugin . \
  --profile-dir ~/.dsh/profiles/web \
  --dsh "$DSH_CLI" \
  --note "刷新后按钮不渲染"
```

真实输出：

```text
复现包已生成 -> /home/me/repro/dsh-repro-2026-11-26T19-00-30-926Z
文件: manifest.json, env.json, plugin.package.json, profile-checks.json, README.txt
```

`dsh-repro-<时间戳>/` 目录建在 `--out` 里（默认当前目录）。时间戳是 ISO-8601 瞬时值，其中的 `:` 和 `.` 被替换成 `-`。

## 用法

```bash
dsh-plugin-repro collect [--out <目录>] [--plugin <插件目录>] [--profile-dir <profile目录>] [--dsh <cli>] [--logs <e2e产物目录>] [--note <说明>]
dsh-plugin-repro --help
```

`collect` 是默认子命令，所以裸跑 `dsh-plugin-repro` 也是收集。参数支持 `--out ./x` 与 `--out=./x` 两种写法。单独一个 `--` 会停止解析选项，但它后面的内容都会变成位置参数，从而触发「不接受多余位置参数」检查并退出 `2`——所以 `--` 在这里没什么用。

## 选项

| 选项 | 默认值 | 说明 |
|---|---|---|
| `--out <目录>` | `.` | 生成 `dsh-repro-<时间戳>/` 的父目录。不存在会自动创建。 |
| `--plugin <目录>` | 无 | 插件目录。产出 `plugin.package.json`，并让 `gitHead` 取自**这个**仓库。目录必须存在（否则退出 `1`）。 |
| `--profile-dir <目录>` | 无 | profile 目录。产出 `profile-checks.json`。目录必须存在（否则退出 `1`）。 |
| `--dsh <cli>` | 无 | `dsh` 可执行文件路径，版本写进 `manifest.dsh`。必须是已存在的文件（否则退出 `1`）。 |
| `--logs <目录>` | 无 | 存放 e2e 产物（`summary.json`、`events.json`）的目录。目录必须存在（否则退出 `1`）。 |
| `--note <说明>` | 无 | 自由文本复现说明，写入 `manifest.note`（同样会脱敏）。 |
| `--help` | — | 打印用法，退出 `0`。 |

## 产出内容

| 文件 | 何时产出 | 内容 |
|---|---|---|
| `manifest.json` | 总是 | `tool`、`toolVersion`（本包自身版本，读自己的 `package.json`）、`createdAt`、`node`、`platform`、`arch`、`cwd`、`gitHead`、`gitHeadNote`、`note`；给了 `--dsh` 时还有 `dsh: { cli, version, ok }`。 |
| `env.json` | 总是 | `DSH_CLI`（`--dsh` 或环境变量 `DSH_CLI`）、`DSH_E2E_HOME`、`cwd`。 |
| `plugin.package.json` | 给了 `--plugin` 且其下有 `package.json` | 插件清单，按 JSON 解析后重新序列化（解析失败则按字符串写出）。两种情况都会过脱敏。 |
| `profile-checks.json` | 给了 `--profile-dir` | `runFileChecks(profileDir, { plugin: null })` 的结果——查全部已声明依赖，不只一个。抛错时写 `{ error: "…" }`。 |
| `logs-summary.json` | 给了 `--logs` 且存在 `summary.json` | `summary.json`，解析后重新序列化（解析失败则原样字符串），已脱敏。 |
| `logs-events.json` | 给了 `--logs` 且存在 `events.json` | `events.json`，处理方式同上。 |
| `logs-README.txt` | 给了 `--logs` 但两个文件都没有 | 说明该目录不像 e2e 产物。 |
| `README.txt` | 总是 | 一段说明，讲清包内内容与脱敏只是启发式的。 |

`gitHead` 是在 **`--plugin` 目录里**跑 `git rev-parse HEAD` 得到的，所以它是「被报告的那个仓库」的 head。没给 `--plugin`，或插件目录不是 git 仓库时，`gitHead` 为 `null`，`gitHeadNote` 写明是哪种情况——**不会**退化成取工具自身仓库的 head。

## API

| 导出 | 签名 | 返回 |
|---|---|---|
| `collectRepro` | `({ out = '.', plugin = null, profileDir = null, dshCli = null, logs = null, note = null } = {})` | `{ dir, files }`——复现包绝对路径与已写文件名列表。 |
| `redact` | `(value)` | 同值，但形似密钥的字符串与密钥键名的字段被替换成 `***`，会递归数组与对象。 |

```js
import { collectRepro, redact } from 'dsh-plugin-repro'

const { dir, files } = collectRepro({ out: './repro', plugin: '.', profileDir: '/home/me/.dsh/profiles/web' })
console.log(dir, files)
console.log(redact({ apiKey: 'abc', tokens: 42 })) // { apiKey: '***', tokens: 42 }
```

## 脱敏

所有写出的内容都先过 `redact`。字符串里的规则：

| 形态 | 变成 |
|---|---|
| `sk-…`（含 `sk-proj-…`、`sk-ant-…`） | `sk-***` |
| URL 里的 `?token=…` / `&token=…` | `?token=***` |
| `Bearer <凭据>` | `Bearer ***` |
| `Basic <base64 类，≥ 8 字符>` | `Basic ***` |
| `scheme://user:口令@host` | `scheme://user:***@host` |
| `scheme://:口令@host` | `scheme://:***@host` |
| `authorization: …`（且后面不是 `Basic`/`Bearer`） | `authorization: ***` |
| `token` / `secret` / `password` / `passwd` / `apiKey` / `openaiKey` / `accessToken` / `refreshToken` 后接 `:` 或 `=` | 值换成 `***` |

对象里，键名**精确**（忽略大小写）等于 `authorization`、`token`、`access_token`、`refresh_token`、`api_key`、`openai_key`、`secret`、`client_secret`、`password`、`passwd`、`pwd`、`cookie`、`credential`、`private_key` 时，整值换成 `***`。匹配是锚定的，所以 `tokens`、`maxTokens`、`prompt_tokens`、`tokenCount` 这类计数不会被误伤。

## 退出码

| 码 | 何时 |
|---|---|
| `0` | 复现包已写出。 |
| `1` | 路径不存在（`--plugin`、`--profile-dir`、`--logs`、`--dsh`），或收集过程抛错。 |
| `2` | 用法错误：未知参数、参数缺值、未知子命令、多余位置参数。 |

## 注意事项

- **脱敏是启发式的，不保证穷尽。** 它按形态匹配，所以非常规的密钥格式、跨行拆开的密钥、或键名不在清单里的值都会留下来。**贴到公开 issue 前请人工复核一遍。**
- **它不主动读 `.env` 或 `credentials` 文件。** 复现包里只有[产出内容](#产出内容)列出的那些东西，不会去扫描或抓取插件目录、profile 目录里的敏感文件。
- **`--help` 和 `--h` 可用，`-h` 不行。** `-h` 会被当成位置参数，作为未知子命令退出 `2`。只认长选项。
- **`--dsh` 必须是文件。** 取值要过 `existsSync`，所以只写命令名（指望走 `PATH`，如 `dsh`）会被拒：`--dsh 不是存在的文件`。请传绝对路径。
- **本工具不启动 DSH。** 不拉实例、不 dump 配置；版本只来自 `<cli> --version`。
- **包内路径是绝对路径。** `manifest.cwd` 与 `env.json` 记录真实文件系统路径——如果目录名本身敏感，发布前自己看一眼。
- **控制台输出是中文**（`复现包已生成 -> …`、`文件: …`）。

## License

MIT
