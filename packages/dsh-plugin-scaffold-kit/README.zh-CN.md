# dsh-plugin-scaffold-kit

[English](./README.md) | 简体中文

一条命令生成新的 **DSH 0.3 插件**仓库骨架，内置 3 套模板（`host-tool`、`ui-panel`、`fullstack`）：bundle 清单、`cordis.patch.yml`、Host/Client 两半（零内部 UI 原语、`--dsw-alias-*` 主题变量、`locale/*.json`、`icon.svg`）、可直接跑通的 `node:test` 单测、构建脚本、可选 E2E 配置与门禁 preflight。

> 终端用户推荐直接通过统一入口 `npx dsh-plugin-toolchain create <name> --template host-tool|ui-panel|fullstack` 创建；仅需独立模板生成器时可直接调用 `dsh-plugin-scaffold-kit`。

> 属于 [**dsh-plugin-toolchain**](https://github.com/metal-huang/dsh-plugin-toolchain) —— 面向 DeepSeek Harness（DSH）插件作者的 13 包测试、隔离运行环境、性能基准与质量门禁工具链。

| 阶段 | 工具包 |
|---|---|
| **脚手架与单测** | **dsh-plugin-scaffold-kit**（当前包） · [dsh-plugin-testkit](https://www.npmjs.com/package/dsh-plugin-testkit) |
| **隔离环境与 E2E** | [dsh-plugin-e2e](https://www.npmjs.com/package/dsh-plugin-e2e) · [dsh-isolated-env](https://www.npmjs.com/package/dsh-isolated-env) · [dsh-llm-mock](https://www.npmjs.com/package/dsh-llm-mock) · [dsh-plugin-ui-actions](https://www.npmjs.com/package/dsh-plugin-ui-actions) · [dsh-session-assert](https://www.npmjs.com/package/dsh-session-assert) |
| **基准与诊断** | [dsh-plugin-bench](https://www.npmjs.com/package/dsh-plugin-bench) · [dsh-plugin-compat](https://www.npmjs.com/package/dsh-plugin-compat) · [dsh-plugin-diagnose](https://www.npmjs.com/package/dsh-plugin-diagnose) · [dsh-plugin-repro](https://www.npmjs.com/package/dsh-plugin-repro) |
| **发布与门禁** | [dsh-plugin-publish-check](https://www.npmjs.com/package/dsh-plugin-publish-check) · [dsh-plugin-gate-kit](https://www.npmjs.com/package/dsh-plugin-gate-kit) |

## 安装

```bash
npm i -D dsh-plugin-scaffold-kit
# 或直接跑，不安装
npx dsh-plugin-scaffold-kit init --dir ./my-plugin --name dsh-my-plugin
```

- Node `>= 22.15.0`，DSH `>= 0.2.2-rc.5`（见 `package.json` 的 `engines`）。
- 运行时依赖：`dsh-plugin-gate-kit`，用于生成门禁 preflight 脚本。

## 快速开始

```bash
npx dsh-plugin-scaffold-kit init --dir ./my-plugin --name dsh-my-plugin
cd my-plugin
npm install && npm run build
```

真实输出：

```text
scaffold 完成 -> /home/me/my-plugin  (bundleId=my-plugin)
写入: package.json, index.js, cordis.patch.yml, src/client.js, build.mjs, .gitignore, README.md, e2e.config.mjs, e2e/smoke.spec.mjs, gate/preflight.mjs

下一步：
  cd /home/me/my-plugin
  npm install && npm run build      # 生成 client.js
  npx dsh-plugin-publish-check check --dir .   # 发布体检
  npx dsh-plugin-e2e run                # 跑 e2e（需先 install-browser）
```

`npm run build` 会把 `src/client.js` 变成包根的 `client.js`——DSH 客户端加载器真正读的就是这个文件。

## 用法

```bash
dsh-plugin-scaffold-kit init [--dir <目标目录>] [--name <包名>] [--template host-tool|ui-panel|fullstack] [--id <bundleId>] [--slot <slotName>] [--force]
dsh-plugin-scaffold-kit --help
```

`init` 是默认子命令，所以 `dsh-plugin-scaffold-kit --name dsh-x` 也会生成骨架（生成到当前目录）。

### 模板类型（`--template`）

| 模板 | 包含内容 |
|---|---|
| `host-tool` *(默认)* | Host Cordis 服务 + Agent 工具注册 + 可运行 `node:test` 单测（无多余前端包体）。 |
| `ui-panel` | Host + Web Client 槽位（`--dsw-alias-*` 主题变量，零内部 UI 原语）、`locale/{en,zh}.json`、`icon.svg`、预生成 `client.js`、`build.mjs` 与 `node:test` 单测。 |
| `fullstack` | 共享核心服务同时通过 Agent 工具与官方 `ctx.connection.fetch.register` 路由暴露 + Web Client 面板（"One operation, two callers"）、`locale/{en,zh}.json`、`icon.svg` 与 `node:test` 单测。 |

> 说明：直接调用旧版 `initScaffold(...)` / `scaffoldFiles(...)` 且未传 `template` 时，仍保持与旧版 `ui-panel` 行为兼容。

## 选项

| 选项 | 默认值 | 说明 |
|---|---|---|
| `--dir <目录>` | `.` | 目标目录。不存在会连同父目录一起创建。 |
| `--name <包名>` | `@local/my-plugin` | 包名，写进 `package.json`、`cordis.patch.yml` 的插件行和生成的 README 标题。 |
| `--template <模板>` | `host-tool` | 模板类型：`host-tool`、`ui-panel` 或 `fullstack`。 |
| `--id <bundleId>` | 由 `--name` 推导 | bundle id，用于 patch 行 id 与客户端模块 id。推导方式是取最后一个 `/` 之后的段，并把 `[A-Za-z0-9_-]` 之外的字符全换成 `-`（`@local/my-plugin` → `my-plugin`）。 |
| `--slot <slotName>` | `conversation.composer.dock` | 客户端半侧注册到的 slot。 |
| `--force` | 关 | 覆盖已存在的文件。具体语义见 [--force 到底做什么](#--force-到底做什么)。 |
| `--help`、`-h`、`help` | — | 打印用法，退出 `0`。 |

## 生成什么

共 10 个文件，父目录都用 `mkdirSync(..., { recursive: true })` 创建：

| 文件 | 内容 |
|---|---|
| `package.json` | `name`、`version: "0.1.0"`、`private: true`、`license: "MIT"`、`type: "module"`、`exports: { ".": "./index.js", "./client": "./client.js" }`、`files: ["index.js", "client.js", "cordis.patch.yml"]`、`scripts.build: "node build.mjs"`，以及 `dsh: { bundle: { patch: "./cordis.patch.yml" }, client: { platform: "web", immediately: true, inject: ["@deepseek-ai/dsh-client-ui-conversation"] } }`。 |
| `index.js` | Host 半侧：一行 `export function apply() {}`，注释说明渲染归 Client 模块管。 |
| `cordis.patch.yml` | `- insert:` 下一条插件行：`id: <bundleId>`、`name: '<包名>'`。 |
| `src/client.js` | 客户端半侧：`window.__ModuleLoader__.load({ id, factory(require) { … } })`、`require('react')`、渲染 48×48 SVG 圆形的 `Decoration` 组件，以及 `apply(ctx)` 里的 `ctx.slots.inject('<slot>', () => ctx.slots.register({ name: '<slot>', id, order: 5 }, Decoration))`。 |
| `build.mjs` | 不打包：读 `src/client.js`，在包根写出 `client.js`，并在开头加 `// GENERATED from src/client.js by build.mjs — do not edit.` |
| `.gitignore` | `node_modules/`、`.tmp/`、`client.js`、`*.log`。 |
| `README.md` | 给新插件的中文 README：开发流程（`npm install` / `npm run build`）、两半各在哪、可选的 e2e 与门禁小节。 |
| `e2e.config.mjs` | `{ plugin: '.', spec: 'e2e/smoke.spec.mjs', out: '.tmp/e2e', channel: 'chromium' }`。 |
| `e2e/smoke.spec.mjs` | 真实 browser mock 闭环：断言 `mock` 存在，用 `h.typeDraft` 输入草稿，`page.keyboard.press('Enter')` 发送，等 mock 默认 `successText`（`已按指令完成。`）渲染，再断言 `mock.requests.length >= 1`。请换成你插件自己的真实断言。 |
| `gate/preflight.mjs` | 导出 `checkNative(dir)`：扫 `node_modules`（含 `@scope/` 下的子包），找出为另一个 OS 构建的 `*-<os>-<arch>` 原生包并返回其名字。直接运行时打印 `[preflight] ok (<平台>)`，或列出问题包并退出 `1`。 |

生成的 `package.json` **故意不带** `repository`、`bin`、`publishConfig`——它是 `private: true`，等真要发布时自己补发布元数据。

## API

| 导出 | 签名 | 返回 |
|---|---|---|
| `renderTemplate` | `({ template = 'host-tool', name, id, slot, e2eConfigName = 'dsh-e2e.config.mjs', includeE2e = false })` | `{ template, name, bundleId, slot, hasClient, files }`——在内存中渲染三套 DSH 0.3 模板之一，不落盘。 |
| `SCAFFOLD_TEMPLATES` | `readonly ['host-tool', 'ui-panel', 'fullstack']` | 支持的模板名列表。 |
| `initScaffold` | `({ dir = '.', name = '@local/my-plugin', template, id, slot = 'conversation.composer.dock', force = false } = {})` | `{ target, bundleId, template, written, skipped }`——目标绝对路径、解析出的 bundle id 与文件清单。`package.json` 已存在且 `force` 为假时抛错。 |
| `scaffoldFiles` | `({ name, id, slot, template })` | `Record<相对路径, 文件内容>`——生成文件的字符串，不落盘。 |

```js
import { initScaffold, scaffoldFiles } from 'dsh-plugin-scaffold-kit'

const r = initScaffold({ dir: './my-plugin', name: 'dsh-my-plugin' })
console.log(r.target, r.bundleId, r.written)

// 或者只看会写出什么
const files = scaffoldFiles({ name: 'dsh-x', id: 'x', slot: 'conversation.composer.dock' })
console.log(Object.keys(files))
```

## --force 到底做什么

`--force` 是**按次全有全无，而且是两道独立的闸**：

1. **`package.json` 闸。** `<dir>/package.json` 已存在且没给 `--force` 时，整次运行在写任何文件之前中止：`目标已存在 package.json：…（用 --force 覆盖）`，退出 `1`。这是唯一会让 scaffold 拒绝执行的情况。
2. **逐文件跳过。** 其余每个生成文件，若已存在则**跳过**（记入 `skipped`）而不是覆盖，运行仍退出 `0`。

所以不给 `--force` 往一个已经有 `index.js` 的目录里生成，会得到一个**半成品**骨架：`package.json` 等文件被写入，`index.js` 保持原样并报 `跳过(已存在): index.js`。给了 `--force`，每个生成文件都被覆盖——包括手改过的——`skipped` 为空。

## 退出码

| 码 | 何时 |
|---|---|
| `0` | 骨架已写出（可能有文件被跳过——看 `跳过(已存在)` 那行）。 |
| `1` | `package.json` 已存在且没给 `--force`，或抛了意外错误。 |
| `2` | 未知子命令，或未知参数——`--dir` / `--name` / `--id` / `--slot` / `--force` 之外的任何 `-…` 参数（`--help` / `-h` 在更早处处理，退出 `0`）。 |

## 注意事项

- **参数缺值不做校验。** `init --dir` 后面什么都不写，会用 `--dir` 的默认值（当前目录）并退出 `0`；`--name`、`--slot` 同理。更糟的是，如果下一个参数本身是开关，它会被**当成值吞掉**：`init --dir --force --name x` 会创建一个名字就叫 `--force` 的目录。请显式传值。
- **`--help` 优先级最高。** 只要出现 `--help` 或 `-h`，或第一个词就是 `help`，就打印用法并退出 `0`——即使同时带了未知参数。但 `init help` **不是**求帮助：`help` 会变成被忽略的位置参数，骨架照常生成。
- **不支持 `--opt=value` 写法。** `--dir=./x` 会被当成未知参数（退出 `2`），要写 `--dir ./x`。
- **`init` 之后的位置参数会被忽略。** `init whatever --name dsh-x` 会把骨架生成到 `.`，且从不提及 `whatever`——那个多余的词不会被校验。
- **生成的 `client.js` 是占位实现。** 它画一个蓝圆，只为让你确认插件能加载、slot 能渲染；请把 `Decoration` 组件和 slot 名换成你真正的 UI。
- **`client.js` 是被 `.gitignore` 挡住的。** `build.mjs` 从 `src/client.js` 重新生成它；改源文件，别改产物。
- **生成的 README 是中文。** 只有这一个文件的语言被模板固定；随便改名或重写。
- **它不安装任何东西。** 不跑 `npm install`、不 git init、不接 profile——它打印的「下一步」只是提示。

## License

MIT
