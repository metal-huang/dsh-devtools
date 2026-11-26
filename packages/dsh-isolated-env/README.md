# dsh-isolated-env

以编程方式起一个**隔离的 DSH 环境**（开发 / 测试 / CI 复用）。一次调用得到一个干净、用完即弃的 DSH：

```js
import { startInstance } from 'dsh-isolated-env'

const inst = await startInstance({ plugin: '/abs/path/to/your/plugin' })
// inst.url    -> http://127.0.0.1:<port>/?token=...
// inst.dshHome -> 本次使用的 DSH_HOME
// inst.stop() -> 关闭实例并清理（自建的 home 会被删；见下面「home 的所有权」）
```

它做的事：临时 `DSH_HOME` + 从 shipped `web` 模板生成 profile + 接线插件（`junction` + `dsh.profile.bundles`）+ 注入 mock provider（让输入框可用）+ seed 默认工作区 + 起 `dsh web` + 抓 token URL。

## 导出的 API

| 导出 | 用途 |
|---|---|
| `startInstance(opts)` | 起一个实例，返回 `{ url, dshHome, port, stop, log }` |
| `freePort()` | 预留一个 loopback 端口再释放 |
| `seedWorkspace(home)` | 给隔离 home 写入默认工作区（否则输入框禁用） |
| `mockPatch(baseURL)` | 生成 mock provider 的 cordis patch 文本 |
| `DEFAULT_DSH_CLI` | 默认 dsh CLI（`DSH_CLI` 环境变量 → 否则 PATH 的 `dsh`/`dsh.cmd`） |
| `acquireSlot(opts)` | **全局并发闸门**：抢一个槽，返回 `release()` |
| `defaultSlots()` | 默认槽位数（按 CPU 折算，2–8；`DSH_E2E_MAX_PARALLEL` 覆盖） |
| `sweep(opts)` | 清理**本库前缀**的残留临时 home |
| `registerUserHome(home)` | 把一个 home 永久登记为「用户资产」（跨进程生效，sweep 永不删） |
| `killChild(child)` / `killActiveInstances()` | 杀子进程（Windows 进程树 / POSIX 进程组） |
| `shouldRemoveHome({ownHome, keepHome})` | 判断某 home 该不该删 |
| `OWN_PREFIXES` | 本库的临时目录前缀：`dsh-isolated-env-`、`dsh-e2e-stdio-` |

## `startInstance` 的全部选项

| 选项 | 默认 | 说明 |
|---|---|---|
| `plugin` | **必填** | 目标插件目录（含 `package.json` 的 `dsh.bundle`） |
| `home` | 自建临时目录 | **指定 DSH_HOME**。⚠️ 见下方「home 的所有权」——指定的 home **永不被删** |
| `profileName` | `'e2e'` | profile 名 |
| `port` | 随机 | 固定端口（一般不用设） |
| `timeoutMs` | `90000` | 等 `dsh web` 就绪的超时 |
| `dshCli` | `DEFAULT_DSH_CLI` | 指定 dsh 可执行文件 |
| `mockBaseURL` | `http://127.0.0.1:9/v1` | mock provider 的 baseURL |
| `extraPatch` | — | 追加到 `cordis.patch.yml` 的额外内容 |
| `keepHome` | `false` | `true` 时连**自建**的临时 home 也保留（便于排查） |
| `maxParallel` | 自动 | 并发槽容量；`0` = 不限制 |
| `slotTimeoutMs` | `600000` | 等并发槽的超时 |

## ⚠️ home 的所有权（最容易踩的坑）

这是本库唯一会**删除目录**的行为，务必看清：

| 情形 | `stop()` / 失败时的行为 |
|---|---|
| 你没传 `home`（库自建临时目录） | **会删**（清理干净） |
| 你没传 `home` 且 `keepHome: true` | 保留 |
| **你传了 `home`（或设了 `DSH_E2E_HOME`）** | **永不删除**——视为用户资产 |

「你传的 home 永不删」这条**跨进程有效**：`home` 会被登记到 `%TEMP%/dsh-e2e-slots/user-homes.json`，任何进程跑 `sweep`/`clean` 都会跳过它。

## 并发闸门（为什么需要它）

并行或反复起实例时，如果没上限，机器会被打满（CPU 峰值）。所以 `startInstance` **默认经过全局 N 槽信号量**：

- 槽目录：`%TEMP%/dsh-e2e-slots/`，**跨进程 / 跨 worktree / 跨项目**有效（靠 `mkdir` 原子性）。
- 容量：按 CPU 折算 2–8；`DSH_E2E_MAX_PARALLEL` 覆盖；`0` = 不限制。
- 满了排队，默认 600s 超时（`slotTimeoutMs` 可调）。
- 持有者进程已死 / `owner.json` 损坏 → 槽**自动回收**，不会死锁。
- 任何失败路径（建目录 / profile / link / patch / 端口 / 启动 / 超时）都会**释放槽**。

## 清理残留（`sweep` / `clean`）

进程被强杀（`kill -9`、IDE 停进程、重启）时 `stop()` 不会执行，临时 home 会残留。用 sweep 清：

```bash
npx dsh-isolated-env clean --dry-run          # 先看会删什么（推荐）
npx dsh-isolated-env clean                    # 真删
npx dsh-isolated-env clean --older-than 60    # 只删 60 分钟前的
npx dsh-isolated-env slots                    # 看并发槽占用
npx dsh-isolated-env reset-slots              # 槽被残留文件卡住时重置
```

`sweep()` 的跳过原因（输出里会显示）：

| 原因 | 含义 |
|---|---|
| `user-home` | 调用方指定的 home（**永不删**） |
| `in-use` | 正在运行（本进程活跃实例 / 其他进程活槽登记的 home） |
| `too-new` | 未到 `--older-than` 阈值 |
| `error` | 读取失败 |

**只清 `OWN_PREFIXES`（`dsh-isolated-env-` / `dsh-e2e-stdio-`）下的目录**，绝不碰 DSH 自身的 `dsh-acl-*` / `dsh-spill-*` / `dsh-workspace-*` / `dsh-subprocess-*`。

## 前置

- 需要已安装的 DSH 运行时：设 `DSH_CLI`（或 PATH 上有 `dsh`）。不需要 DSH 源码树。
- **Node >= 22.15.0**（`node:zlib` 的 zstd API 自 v22.15 / v23.8 起提供）。
- 每次调用独立 `DSH_HOME` + 随机端口，多项目/并行互不污染。
