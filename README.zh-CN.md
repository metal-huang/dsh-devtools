# dsh-devtools

[English](./README.md) | 简体中文

一套用于**开发、测试、诊断、发布 DeepSeek Harness（DSH）插件**的工具箱。13 个包，一个目标：让插件开发不再靠猜。

```bash
npm i -D dsh-plugin-e2e        # DSH 插件的端到端测试
npx dsh-plugin-e2e install-browser
npx dsh-plugin-e2e init        # 生成 e2e.config.mjs + spec 骨架
npx dsh-plugin-e2e run         # 隔离 dsh web + mock 模型 + Playwright
```

## 为什么做这个

写 DSH 插件本身不难，难的是回答：**它真在真实界面里跑通了吗？我插件装了为什么没生效？还跟最新的 DSH 兼容吗？发出去的包会不会在用户那儿崩？** 这个仓库用一组小而可组合的工具回答这些问题，而不是一个大而全的框架。

## 包一览

### 核心（同版本发布）

| 包 | 做什么 |
|---|---|
| **[dsh-plugin-e2e](./packages/dsh-plugin-e2e)** | E2E 运行器：隔离 `dsh web` + 脚本化 mock 模型 + Playwright + 感知（事件/截图/trace/断言）。四条通道：`browser`、`http`、`stdio`、`desktop`。 |
| [dsh-isolated-env](./packages/dsh-isolated-env) | 以编程方式起隔离 DSH 环境：临时 `DSH_HOME`、shipped profile、插件接线、mock provider、seed 工作区、token URL。一次调用启停。同时提供**全局并发闸门**与**临时目录清理**。 |
| [dsh-llm-mock](./packages/dsh-llm-mock) | 自包含、OpenAI 兼容、可脚本化的 mock 模型服务。不需要 DSH 源码树，不需要真 key。序列：`success` / `stall` / `tool_call`。 |
| [dsh-plugin-compat](./packages/dsh-plugin-compat) | DSH 版本探测、能力指纹、以及可复用的 profile/插件文件检查（其他工具都建在它上面）。 |
| [dsh-plugin-diagnose](./packages/dsh-plugin-diagnose) | 回答"插件装了但没生效"：依赖、链接、`dsh.bundle`、patch 文件、`client.js`，外加官方 `--dump-config` 的警告。 |
| [dsh-plugin-ui-actions](./packages/dsh-plugin-ui-actions) | DSH UI 的 Playwright 动作库：启动、关引导弹窗、写 localStorage 开关、拦请求 mock、键入草稿、点击/等待、几何测量、像素金标准、aria 快照。 |
| [dsh-session-assert](./packages/dsh-session-assert) | 解码多帧 zstd 会话日志并做断言（`turn/end`、`assistant`、`contains`）——给开发者和 CI 用。 |

### 工具

| 包 | 做什么 |
|---|---|
| [dsh-plugin-scaffold-kit](./packages/dsh-plugin-scaffold-kit) | 生成新的 DSH UI 插件仓库骨架：bundle 清单、`cordis.patch.yml`、host/client 两半、构建脚本、最小 e2e 配置、门禁 preflight。 |
| [dsh-plugin-testkit](./packages/dsh-plugin-testkit) | 在沙箱里单测插件的客户端半侧（假 `window.__ModuleLoader__` + React 桩），捕获 slot 注册并断言。不开浏览器的快速测试。 |
| [dsh-plugin-bench](./packages/dsh-plugin-bench) | 量插件每轮的耗时：跑 e2e 配置 N 次，给出 min/mean/p50/p95/max 延迟与通过率，可选与基线对比。 |
| [dsh-plugin-publish-check](./packages/dsh-plugin-publish-check) | 发布前体检：元数据、入口/bin/files 目标**是否真存在且真打进包**、`dsh.bundle` + patch + `client.js`、运行时依赖，可选 `npm pack` 试打包。 |
| [dsh-plugin-gate-kit](./packages/dsh-plugin-gate-kit) | 跨 OS 原生包 preflight（就是"`node_modules` 被另一个系统装过"那个经典坑）+ `init` 往仓库里铺 `gate/preflight.mjs`。 |
| [dsh-plugin-repro](./packages/dsh-plugin-repro) | 收集可复现包用于报 bug：版本、环境（**已脱敏**）、插件 `package.json`、profile 诊断、可选 e2e 日志。 |

## 环境要求

- **Node >= 22.15.0**（会话日志解码用到 `node:zlib` 的 zstd API，该 API 自 v22.15 / v23.8 起提供）。
- 任何要起实例的功能都需要 DSH 运行时：设置 `DSH_CLI`（或让 `dsh` 在 `PATH` 上）。
- `browser` 通道需要浏览器：默认自带 Chromium（`npx dsh-plugin-e2e install-browser`，`channel: 'chromium'`），或用系统 Edge（`channel: 'msedge'`）。

## 典型用法

**从零起一个新插件**
```bash
npx dsh-plugin-scaffold-kit init --dir ./my-plugin --name dsh-my-plugin
cd my-plugin && npm install && npm run build
npx dsh-plugin-e2e run
```

**查插件到底有没有接上**
```bash
npx dsh-plugin-diagnose --profile-dir ~/.dsh/profiles/web --plugin dsh-my-plugin
```

**发布前自查**
```bash
npx dsh-plugin-publish-check check --dir . --pack
```

**安全地报 bug**
```bash
npx dsh-plugin-repro collect --plugin . --profile-dir ~/.dsh/profiles/web --dsh "$DSH_CLI"
```

## 本仓库自身

```bash
npm install
npm run check          # 门禁：preflight + 依赖 + lint + 重复 + 格式 + 测试 + 发布契约 CLI 逐包自检（selfcheck）+ 消费者冒烟
npm run selfcheck      # 吃自己的狗粮：对每个包跑 publish-check
npm run e2e:smoke      # 一键 e2e 冒烟：scaffold→build→e2e 闭环，全程安全路径、自动建/清临时目录
npm run publish:plan   # 按依赖拓扑序的发布计划（不联网）
npm run publish:dry    # 逐包 npm publish --dry-run
npm run publish:packages  # 真发布，按依赖序，失败即停
```

**`e2e:smoke` 验证的边界**：它用本仓库 `scaffold-kit` 临时生成一个插件，再用本仓库的 E2E/mock 工具驱动真实隔离 DSH 与浏览器。这是**工具链自举闭环**，不是本仓库产品自测——被测插件不是本仓库任何发布包，不能据此宣称本仓库自身产品功能已有 E2E 覆盖。

- `gate/` —— 本仓库自己的门禁（lint / 重复代码 / 格式 / 依赖边 / 消费者冒烟）。
- `docs/` —— 规范、测试记录、待办。
- `AGENTS.md` —— 在本仓库工作的 agent 与人的规则。

## 关于安全

- 会删目录的工具**只动自己的临时前缀**（`dsh-isolated-env-*`、`dsh-e2e-stdio-*`）。你显式指定的 home（`home` / `DSH_E2E_HOME`）**永不删除**——这条保护是全局登记的，跨进程也成立。
- `dsh-plugin-repro` 输出前会脱敏常见密钥形态，但属**启发式**：把复现包贴到公开 issue 前请人工复核。
- 并行的 e2e 运行受全机器范围的槽位信号量约束（`%TEMP%/dsh-e2e-slots/`）；可用 `DSH_E2E_MAX_PARALLEL` 覆盖。

## 许可证

MIT
