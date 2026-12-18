# dsh-plugin-compat

[English](./README.md) | 简体中文

只回答一个问题——**当前这套 DSH 能不能跑这套工具？**——外加版本探测、能力指纹、profile/插件文件检查这些别的工具可以直接复用的能力。

> 属于 [**dsh-plugin-toolchain**](https://github.com/metal-huang/dsh-plugin-toolchain) —— 面向 DeepSeek Harness（DSH）插件作者的 13 包测试、隔离运行环境、性能基准与质量门禁工具链。

| 阶段 | 工具包 |
|---|---|
| **脚手架与单测** | [dsh-plugin-scaffold-kit](https://www.npmjs.com/package/dsh-plugin-scaffold-kit) · [dsh-plugin-testkit](https://www.npmjs.com/package/dsh-plugin-testkit) |
| **隔离环境与 E2E** | [dsh-plugin-e2e](https://www.npmjs.com/package/dsh-plugin-e2e) · [dsh-isolated-env](https://www.npmjs.com/package/dsh-isolated-env) · [dsh-llm-mock](https://www.npmjs.com/package/dsh-llm-mock) · [dsh-plugin-ui-actions](https://www.npmjs.com/package/dsh-plugin-ui-actions) · [dsh-session-assert](https://www.npmjs.com/package/dsh-session-assert) |
| **基准与诊断** | [dsh-plugin-bench](https://www.npmjs.com/package/dsh-plugin-bench) · **dsh-plugin-compat**（当前包） · [dsh-plugin-diagnose](https://www.npmjs.com/package/dsh-plugin-diagnose) · [dsh-plugin-repro](https://www.npmjs.com/package/dsh-plugin-repro) |
| **发布与门禁** | [dsh-plugin-publish-check](https://www.npmjs.com/package/dsh-plugin-publish-check) · [dsh-plugin-gate-kit](https://www.npmjs.com/package/dsh-plugin-gate-kit) |

```bash
npx dsh-plugin-compat check
```

```text
compat check:
  DSH version = 0.2.2-rc.5   engines.dsh=>=0.2.2-rc.5
  testedOn    = 0.2.2-rc.5, 0.2.3-alpha.2
  verdict     = OK
  self-test   = ok (dump-config ok)

=== ✓ OK ===
```

## 安装

```bash
npm i -D dsh-plugin-compat
```

**Node >= 22.15.0**。凡是会调 `dsh` 命令的能力都需要已安装的 DSH 运行时（`engines.dsh`：`>=0.2.2-rc.5`，实测于 `0.2.2-rc.5` 与 `0.2.3-alpha.2`）。

## 快速开始

```bash
# 机器可读，给脚本和 CI 用
npx dsh-plugin-compat check --json

# 指定 CLI 与 profile
npx dsh-plugin-compat check --dsh "C:/path/to/dsh.cmd" --profile web
```

```js
import { compatCheck } from 'dsh-plugin-compat'

const r = compatCheck({ dshCli: 'dsh', profile: 'web' })
console.log(r.verdict, r.ok, r.version)
```

## CLI

```text
dsh-plugin-compat check [--dsh <cli>] [--profile web] [--json]
```

| 参数 | 默认 | 说明 |
|---|---|---|
| `check` | 可省略 | 唯一子命令；不写也默认按 `check` 处理 |
| `--dsh <cli>` | `DSH_CLI`，否则 Windows 的 `dsh.cmd` / 其他平台的 `dsh` | 要探测的 dsh 可执行文件 |
| `--profile <name>` | `web` | 自测所用的 shipped profile 模板 |
| `--json` | 关 | 输出原始结果对象，而不是摘要 |
| `--help`、`-h` | — | 打印用法，退出 `0` |

退出码：`0` = 可用（`verdict` 为 `OK`/`WARN` **且**自测通过），`1` = 不可用，`2` = 用法错误（未知子命令或未知参数）。未知参数会在真正执行任何东西之前就被拒掉。

## verdict 的判定

verdict 来自"探测到的版本"与**本包自己**的 `package.json` 比对——`engines.dsh` 是下限，`dshTestedOn` 是真正验证过的版本清单。

| verdict | 条件 | 含义 |
|---|---|---|
| `OK` | 版本在 `dshTestedOn` 里 | 正好在这个版本上验证过 |
| `WARN` | 达到 `engines.dsh` 下限但不在 `dshTestedOn` | 更新/未验证；预期可用，但没实测过 |
| `UNSUPPORTED` | 低于 `engines.dsh` 下限 | 请升级 DSH |
| `UNKNOWN` | 版本探测失败或无法解析 | 判不了 |

`ok` 比 verdict 更严：它还要求**自测**通过。自测会在一个全新临时 `DSH_HOME` 里跑 `dsh --profile <name> --dump-config`，有输出就算通过。所以 `WARN` + 自测通过仍然退出 `0`，而 `WARN` + 自测失败退出 `1`。

> `dshTestedOn` 是纯字符串匹配，不是版本范围。`0.2.2-rc.6` 即使没有相关改动，在被加进清单之前依然报 `WARN`。

## API

以下全部从包根导出。

| 导出 | 签名 | 用途 |
|---|---|---|
| `compatCheck(opts?)` | `{ dshCli?, profile? }` | 完整判定：`{ dshCli, version, versionOk, enginesRange, testedOn, verdict, selfTest, ok }` |
| `detectVersion(dshCli)` | — | 跑 `dsh --version`，得 `{ dshCli, version, ok, firstStderrLine }` |
| `runDsh(dshCli, args, opts?)` | `opts`：`{ env?, cwd? }` | `{ status, stdout, stderr, error }`；始终经 shell |
| `buildCmdline(dshCli, args)` | — | 全引号化的命令行字符串（防注入） |
| `probeProfile(dshCli, profile?, opts?)` | `opts`：`{ keepHome? }` | 单个 profile 的能力指纹 |
| `fingerprint(opts?)` | `{ dshCli?, profile?, keepHome? }` | `{ dshCli, version, versionOk, profile, capabilities, signature }` |
| `compareFingerprints(fps)` | 指纹数组 | 跨版本差异报告 |
| `extractWarnings(result)` | `runDsh` 的结果 | `patch: entry ... not found` / `error:` 行的数组 |
| `compareVer(a, b)` | 两个已解析版本 | `-1` / `0` / `1` |
| `readJson(path)` | — | 解析后的 JSON，任何失败都返回 `null` |
| `runFileChecks(profileDir, opts?)` | `opts`：`{ plugin? }` | `{ profileDir, plugin, checks, issues, notes }` |

### `probeProfile` / `fingerprint` 的输出

`probeProfile` 会建一个临时 `DSH_HOME`（前缀 `dsh-compat-`），在里面创建 `profiles/<name>/`，跑完两条 dump 命令后把 home 删掉——除非 `keepHome: true`。设置 `DSH_E2E_DRY_RUN=1` 时不执行删除：返回的 `home` 是实际保留路径，`dryRun` 为 `true`、`cleanup` 为 `dry-run-kept`，并打印带该路径的 `[cleanup][dry-run]` 日志。

| 字段 | 含义 |
|---|---|
| `profile` | 被探测的 profile 名 |
| `home` | `keepHome`/dry-run 时的实际保留路径，或 `'(temp, removed)'` |
| `dryRun` / `cleanup` | dry-run 状态 / `removed`、`kept`、`dry-run-kept` 或 `failed`；`failed` 时 `home` 保留真实路径 |
| `dumpConfig` | `{ supported, exitCode, lines, sha, warnings }` |
| `dumpSchema` | `{ supported, exitCode, lines, sha }` |

`fingerprint` 把它压缩成 `signature` = `sha256(version|dumpConfig.sha|dumpSchema.sha)` 的前 16 位十六进制——用来廉价判断"同一个 DSH、同一套能力"。

`compareFingerprints(fps)` 返回 `{ count, signatures, allSameSignature, perVersion }`，其中 `perVersion` 带 `version`、`dumpLines`、`schemaLines`、`dumpExit`、`schemaExit`。它是拿每一项跟 `fps[0]` 比。⚠️ 传空数组**不会抛错**——返回 `{ count: 0, signatures: [], allSameSignature: true, perVersion: [] }`，因为 `Array.prototype.every` 对空数组恒为真。所以 `allSameSignature: true` 在 `count > 0` 之外什么都不能证明。

### `runFileChecks` 到底查什么

给它一个 profile 目录（如 `~/.dsh/profiles/web`），它会逐个遍历依赖；传了 `opts.plugin` 就只查那一个：

| 检查项 | 不通过时的状态 |
|---|---|
| profile 的 `package.json` 可读 | `bad`——并且直接返回 |
| 依赖已在 profile `dependencies` 里声明 | `bad`，附 `dsh plugin ... add` 修复建议 |
| 已装在 `node_modules/<name>` 下 | `bad` |
| 符号链接可解析（`realpathSync`） | `bad`——"悬空链接"。注意 `existsSync` 本身就会跟随链接，所以彻底悬空的链接通常上一行就报"未安装"了；这一支兜的是"检查间隙里目标消失"的竞态 |
| 插件 `package.json` 可读 | `bad` |
| 声明了 `dsh.bundle` | `warn`（库/工具包本来就没有，属正常） |
| `dsh.bundle.patch` 指向的文件存在 | `bad` |
| 包声明了 client 时 `client.js` 存在 | `bad`——"UI 不会显示"。先看 `dsh.bundle` 是否存在，再看 `dsh.client` / `exports['./client']` 是否有值（`exports['.']` **不是** client 标志）。产物路径由 `clientEntryPath(pkg)` 从 `exports['./client']` 声明的目标解析（字符串 / 条件对象 / 数组任一写法）：存在即通过，否则回退根 `client.js`（声明路径缺失或未声明路径都会回退）；错误 detail 指向声明路径。**没有** `dsh.bundle` 的包根本不会被查，所以普通库是安全的。 |

每项是 `{ status, name, detail, fix }`，`status` 取 `ok` / `warn` / `bad`。`bad` 的项名进 `issues`，`warn` 的进 `notes`。

## 注意事项与坑

- **0.2.x 的 `dump-config-schema` 会输出内容却返回 RC=1。** 所以 `supported` 只看"stdout 是否非空"，绝不看退出码。别把它"修"成判 `status === 0`。
- **所有调用都经 `shell: true`**，因为 Windows 的 `.cmd` shim 无法直接 spawn。`buildCmdline` 给可执行文件和**每一个**参数都加引号并转义 `"`——正是这一点挡住了 `&`、`|`、`;`、`>` 被 shell 解释。不要绕开它自己写 `spawn`。
- **`runDsh` 有 120 秒硬超时**，且非零退出不会抛错；请自己检查 `status` / `error`。
- **自测会建真实临时 home 并跑真实 CLI**，所以 `check` 的耗时是秒级，不是毫秒级。
- **`runFileChecks` 只查文件。** 它不启动 DSH，也无法判断插件配置在语义上是否正确——那要靠 `extractWarnings` 读 `dump-config` 的警告。
- **compat 判定针对的是本包自己的 manifest**，不是你的插件。`compatCheck` 读的是 `dsh-plugin-compat` 的 `package.json` 来取 `engines.dsh` / `dshTestedOn`，完全不看你正在开发的包。
- **版本比较是一个手写的小 semver**，够用于 `0.x` 的下限判定（release > prerelease，数字段按数值比）。它不是完整 semver 实现。

## License

MIT
