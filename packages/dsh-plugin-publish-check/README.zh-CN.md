# dsh-plugin-publish-check

[English](./README.md) | 简体中文

插件包的发布体检：查元数据、查入口目标是否真实存在，并在 `--pack` 下查这些入口**是否真进了 tarball**。

> 属于 [**dsh-plugin-toolchain**](https://github.com/metal-huang/dsh-plugin-toolchain) —— 面向 DeepSeek Harness（DSH）插件作者的 13 包测试、隔离运行环境、性能基准与质量门禁工具链。

| 阶段 | 工具包 |
|---|---|
| **脚手架与单测** | [dsh-plugin-scaffold-kit](https://www.npmjs.com/package/dsh-plugin-scaffold-kit) · [dsh-plugin-testkit](https://www.npmjs.com/package/dsh-plugin-testkit) |
| **隔离环境与 E2E** | [dsh-plugin-e2e](https://www.npmjs.com/package/dsh-plugin-e2e) · [dsh-isolated-env](https://www.npmjs.com/package/dsh-isolated-env) · [dsh-llm-mock](https://www.npmjs.com/package/dsh-llm-mock) · [dsh-plugin-ui-actions](https://www.npmjs.com/package/dsh-plugin-ui-actions) · [dsh-session-assert](https://www.npmjs.com/package/dsh-session-assert) |
| **基准与诊断** | [dsh-plugin-bench](https://www.npmjs.com/package/dsh-plugin-bench) · [dsh-plugin-compat](https://www.npmjs.com/package/dsh-plugin-compat) · [dsh-plugin-diagnose](https://www.npmjs.com/package/dsh-plugin-diagnose) · [dsh-plugin-repro](https://www.npmjs.com/package/dsh-plugin-repro) |
| **发布与门禁** | **dsh-plugin-publish-check**（当前包） · [dsh-plugin-gate-kit](https://www.npmjs.com/package/dsh-plugin-gate-kit) |

## 安装

```bash
npm i -D dsh-plugin-publish-check
```

## 快速开始

```bash
# 人读
npx dsh-plugin-publish-check check --dir packages/my-plugin

# 机读
npx dsh-plugin-publish-check check --dir packages/my-plugin --json

# 额外校验 npm tarball 里真的有入口文件
npx dsh-plugin-publish-check check --dir packages/my-plugin --pack
```

输出示例：

```text
release check: packages/my-plugin
  ✓ name  my-plugin
  ✓ version  0.1.0
  ✓ private  不是 private
  ✓ license  MIT
  ✓ repository  git+https://github.com/you/repo.git
  ✓ description
  ✓ main  ./index.js
  ✓ exports/./client  ./client.js
  ✓ files: index.js
  ✓ dsh.bundle
  ✓ dsh.bundle.patch  ./cordis.patch.yml
  ✓ client 产物 client.js
  ✓ 运行时 dependencies  无
  ✓ npm pack --dry-run  可打包，6 个文件
  ✓ tarball 含入口文件  exports/bin/main/types 均被打包

=== ✓ 通过 ===
```

每行一项检查：`✓` 通过、`⚠` 警告、`✗` 错误。错误行会带 `→ fix` 修复建议。

## 用法 / API

### CLI

| 命令 | 作用 |
|---|---|
| `check --dir <dir>` | 对 `<dir>` 跑检查 |

`check` **不能省**——省掉是用法错误（退出 `2`）。

### 选项

| 选项 | 默认值 | 含义 |
|---|---|---|
| `--dir <dir>` | `.` | 要检查的包目录。必须是**独立的两个 token**：`--dir path`，不是 `--dir=path` |
| `--json` | 关 | 打印完整的 `{ dir, checks, errors, warnings }` 对象 |
| `--pack` | 关 | 额外跑 `npm pack --dry-run --json`，校验入口目标是否真进了 tarball |
| `--help`、`-h` | — | 打印用法并退出 `0` |

### 退出码

| 码 | 含义 |
|---|---|
| `0` | 无错误（允许有警告） |
| `1` | 至少一个错误 |
| `2` | 用法错误：缺/未知子命令、`--dir` 缺值 |

### 编程接口

```js
import { checkPublish, entriesMissingFromTarball, expandGlob } from 'dsh-plugin-publish-check'

const r = checkPublish('packages/my-plugin', { pack: true })
```

| 导出 | 签名 | 返回 |
|---|---|---|
| `checkPublish` | `checkPublish(dir, { pack = false })` | `{ dir, checks, errors, warnings }` |
| `entriesMissingFromTarball` | `entriesMissingFromTarball(targets, packedPaths, dir?)` | `[[label, missingPath], …]` |
| `expandGlob` | `expandGlob(dir, pattern)` | 匹配该模式的相对路径（正斜杠） |

`checks` 是 `{ status, name, detail, fix }` 数组，`status` 取 `'ok' | 'warn' | 'error'`。`errors` / `warnings` 里只有检查项的**名字**。

## 检查哪些东西

### package.json 元数据

| 检查 | 结果 |
|---|---|
| `name` | 缺失即错误 |
| `version` | 缺失即错误；恰好是 `0.0.0` 记**警告** |
| `private` | 为 `true` 即错误（npm 拒绝发布） |
| `license` | 有 `license` 字段**或**有 `LICENSE` / `LICENSE.md` / `LICENSE.txt` 文件即通过；否则警告 |
| `repository` | 缺失记警告；**仍是占位符**（`<…>`、`your-org`、`example.com`）也记警告 |
| `description` | 缺失记警告 |

### 入口目标是否真实存在

会收集这些字段并逐个在磁盘上解析：

- `main`（字符串）
- `types`（字符串）
- `bin`——字符串形式，或对象形式的每一个值
- `exports`——递归遍历，只收「目标像源文件」（`*.js`、`*.mjs`、`*.cjs`、`*.json`、`*.d.ts`、`*.ts`）或含 `*` 的字符串值

字面路径：存在即通过，不存在记**错误**。通配路径：在目录下展开，有匹配则通过并报匹配数，**一个都匹配不到记错误**（`检查 glob 路径 / 先 build`）。

### `bin` 的跨平台执行契约

对每个 `.js` / `.mjs` / `.cjs` 命令目标，额外做两项零网络检查，违反即**错误**：

- 路径**不能以 `./` 开头**——npm 可能把 `./bin/x.mjs` 判为 invalid，并在发布时移除这个命令；
- 首行必须恰好是 `#!/usr/bin/env node`——POSIX 下 `npx` 会直接执行 bin 软链，没有 shebang 的 JavaScript 文件会被当成 shell 脚本。

这两项专门补「文件存在、tarball 也正常，但装到 Linux/macOS 后命令仍不能跑」的盲区。

### `files` 条目

每个非通配条目都必须在磁盘上存在；不存在记**警告**（删掉该条或补上目录）。通配条目在这一步跳过。

### DSH bundle

| 检查 | 结果 |
|---|---|
| 有 `dsh.bundle` | 通过；该包按 DSH 插件对待 |
| `dsh.bundle.patch` | 若是字符串，文件必须存在，否则错误 |
| client 产物 | 若设了 `dsh.client` 或 `exports['./client']`：产物位于 `exports['./client']` 声明的路径即通过；支持字符串、由受支持条目组成的数组，以及 `default` / `import` / `require` / `node` 条件对象，其它条件不解析；否则回退根 `client.js`（声明路径缺失或未声明路径都会回退）；两者都不存在才报错（`UI 不显示`），detail 指向声明路径（或 `client.js`） |

**没有 `dsh.bundle` 表示「库/工具包」，不是「插件坏了」。** 这种情况跳过 bundle 相关检查，改记一行 `包类型 非 DSH 插件包` 的通过项——不误报。

### 运行时依赖

- 插件包（有 `dsh.bundle`）带任何 `dependencies`：记**警告**——确认可安装，或改为构建时 bundle。
- 库/工具包：有依赖按正常处理。

### `--pack`：tarball 里到底有没有入口文件

这一项专抓真实发布盲区：磁盘上一切看起来都对，但 `files` 悄悄把入口排除在外，发出去的包直接用不了。

带 `--pack` 时，工具在包目录跑 `npm pack --dry-run --json`，然后：

1. 报打包是否成功、产出几个文件；
2. 把收集到的 `main` / `types` / `bin` / `exports` 目标与打包文件清单比对，**通配 exports 先展开成具体文件**；
3. 每个缺失目标单独记一条**错误**（`tarball 缺少 <label>`），提示把文件纳入 `files` 或修正入口字段。

例子——`files: ["dist/"]`，而 `main` 指向 `src/index.mjs`：

```text
  ✓ main  ./src/index.mjs
  ✓ npm pack --dry-run  可打包，4 个文件
  ✗ tarball 缺少 main  src/index.mjs   → 把该文件纳入 files（或修正 exports/bin/main/types）
  ✗ tarball 缺少 exports/.  src/index.mjs   → …
```

不带 `--pack` 时这个缺陷完全看不见。CI 里发布前建议一律带 `--pack`。

## 注意事项

- `--pack` 需要 `PATH` 上有可用的 `npm`；检查通过 `shell: true` 调外部命令。
- `--pack` 只做 **dry run**——不往 registry 写任何东西，也不留下 tarball。
- `--dir` 与 `--pack` 都是按位置从 `argv` 里读的；`--dir=value` 不被识别，会静默退回当前目录。务必用 `--dir <dir>` 两个 token。
- 警告永远不会让构建失败。需要严格门禁时，用 API 判 `errors.length`，或解析 `--json`。
- 没有 `package.json` 时只报一条 `package.json` 错误并提前结束。

## License

MIT
