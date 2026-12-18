# dsh-isolated-env

[English](./README.md) | 简体中文

一次函数调用起一个**用完即弃、完全隔离的 DSH 环境**：临时 `DSH_HOME` + 从 shipped `web` 模板生成的 profile + 接线你的插件 + 让输入框可用的 mock 模型 + seed 好的默认工作区 + 一个正在跑的 `dsh web` 的 token URL。

> 属于 [**dsh-plugin-toolchain**](https://github.com/metal-huang/dsh-plugin-toolchain) —— 面向 DeepSeek Harness（DSH）插件作者的 13 包测试、隔离运行环境、性能基准与质量门禁工具链。

| 阶段 | 工具包 |
|---|---|
| **脚手架与单测** | [dsh-plugin-scaffold-kit](https://www.npmjs.com/package/dsh-plugin-scaffold-kit) · [dsh-plugin-testkit](https://www.npmjs.com/package/dsh-plugin-testkit) |
| **隔离环境与 E2E** | [dsh-plugin-e2e](https://www.npmjs.com/package/dsh-plugin-e2e) · **dsh-isolated-env**（当前包） · [dsh-llm-mock](https://www.npmjs.com/package/dsh-llm-mock) · [dsh-plugin-ui-actions](https://www.npmjs.com/package/dsh-plugin-ui-actions) · [dsh-session-assert](https://www.npmjs.com/package/dsh-session-assert) |
| **基准与诊断** | [dsh-plugin-bench](https://www.npmjs.com/package/dsh-plugin-bench) · [dsh-plugin-compat](https://www.npmjs.com/package/dsh-plugin-compat) · [dsh-plugin-diagnose](https://www.npmjs.com/package/dsh-plugin-diagnose) · [dsh-plugin-repro](https://www.npmjs.com/package/dsh-plugin-repro) |
| **发布与门禁** | [dsh-plugin-publish-check](https://www.npmjs.com/package/dsh-plugin-publish-check) · [dsh-plugin-gate-kit](https://www.npmjs.com/package/dsh-plugin-gate-kit) |

```js
import { startInstance } from 'dsh-isolated-env'

const inst = await startInstance({ plugin: '/abs/path/to/your/plugin' })
console.log(inst.url)      // http://127.0.0.1:<port>/?token=...
await inst.stop()          // 杀掉子进程，删掉它自建的临时 home
```

## 安装

```bash
npm i -D dsh-isolated-env
```

需要**已安装的 DSH 运行时**（不需要 DSH 源码树）和 **Node >= 22.15.0**：

```bash
export DSH_CLI=/path/to/dsh        # 或者 PATH 上本来就有 dsh / dsh.cmd
```

## 快速开始

```js
import { startInstance } from 'dsh-isolated-env'

const inst = await startInstance({
  plugin: '/abs/path/to/my-plugin',   // 必填：含 package.json + dsh.bundle 的目录
  timeoutMs: 120000,                  // 默认 90000
})

try {
  // inst.url      -> 直接用浏览器打开（已带鉴权 token）
  // inst.dshHome  -> 本次使用的 DSH_HOME
  // inst.port     -> loopback 端口
  // inst.log()    -> 子进程到目前为止的全部输出
  console.log(inst.url)
} finally {
  await inst.stop()
}
```

## `startInstance` 到底做了什么

按顺序执行，任何一步失败都会回滚：

1. 先抢一个**全局并发槽**（见下文）——在创建任何东西之前抢，这样排队超时不会留下没人管的 home。
2. 建 home：`mkdtemp(%TEMP%/dsh-isolated-env-tmptest-<kind>-*)`（`<kind>` 如 `web`/`stdio`），并写入 `.dsh-isolated-env-owner.json`（格式版本、随机 UUID、创建时间、包名/版本）；或直接使用你传的 `home`。
3. seed 默认工作区（`<home>/storages/workspace.json`）——全新 home 没有工作区，没有它输入框是禁用的。
4. 从 shipped 模板生成 profile：`dsh --profile <name> --from-default-profile web --dump-config`。**若 `<home>/profiles/<name>/package.json` 已存在则跳过**，所以预热过的 home 会被复用。
5. 接线插件：在 `<profile>/node_modules/<pkg.name>` 建 `junction`（Windows）/ `dir` 符号链接（POSIX），并往 profile 的 `package.json` 里写 `dependencies` 和 `dsh.profile.bundles`。
6. 写 `cordis.patch.yml`：一个 mock provider（`llm-pi-ai`，模型 `mock/echo`）加指向它的 `agent-default-model`；有 `extraPatch` 就追加在后面。
7. 选端口（`opts.port` 或"先预留再释放"的 loopback 端口），spawn `dsh --profile <name> --no-open --port <port>`，从 stdout/stderr 里抓 `dsh web: http://...`。

## API

以下全部是包根（`./src/index.mjs`）真实导出的具名符号。

| 导出 | 用途 |
|---|---|
| `startInstance(opts)` | 起一个实例，返回 `{ url, dshHome, port, stop, log }`；`stop()` 返回直接清理结果 |
| `freePort()` | 预留一个 loopback 端口再释放；跳过 Fetch bad port，最多 probe 5 次 |
| `seedWorkspace(home)` | 写入默认 `workspace.json`（已存在则什么都不做） |
| `mockPatch(baseURL)` | mock provider 的 `cordis.patch.yml` 文本 |
| `DEFAULT_DSH_CLI` | 取 `DSH_CLI` 环境变量，否则 Windows 的 `dsh.cmd` / 其他平台的 `dsh` |
| `acquireSlot(opts)` | 抢一个全局并发槽，返回可 await 的 `release()` |
| `defaultSlots()` | 默认槽容量（按 CPU 折算 2–8；`DSH_E2E_MAX_PARALLEL` 可覆盖） |
| `resetSlots()` | 只回收死槽/符合条件的无主槽，返回 `{ existed, dir, scanned, reclaimed, retained }` |
| `createTempHome(kind)` | 创建临时 home 及其所有权 marker |
| `safeRemoveHome(dir, opts)` | 删除有有效 marker 的 home；旧目录必须显式 `allowLegacyUnowned: true` |
| `removeTempLink(linkPath, allowedRoot?)` | 在允许根内 unlink 已确认的链接，空占位目录仅 rmdir |
| `sweep(opts)` | 清理本库前缀且有有效 marker 的残留临时 home |
| `registerUserHome(home)` | 登记用户资产，本库跨进程 sweep 会跳过它 |
| `killChild(child)` | 杀子进程（Windows 杀进程树，POSIX 杀进程组） |
| `killActiveInstances(opts)` | 杀掉本进程起过的所有子进程（`{ keepHomes }`，默认 `false`），返回逐项清理结果数组 |
| `shouldRemoveHome({ ownHome, keepHome })` | `ownHome && !keepHome`，即删除判定 |
| `OWN_PREFIXES` | 本库拥有的两个临时 home 前缀 |

## `startInstance` 的全部选项

十一个，默认值均取自源码：

| 选项 | 默认 | 说明 |
|---|---|---|
| `plugin` | **必填** | 目标插件目录；被 link 的是它 `package.json` 里的 `name` |
| `home` | 自建临时目录 | 显式 `DSH_HOME`；登记后由本库清理路径跳过 |
| `profileName` | `'e2e'` | profile 名（也是 `profiles/` 下的目录名） |
| `port` | 随机 | 固定端口；一般不用设。6566 等 Fetch bad port 会在 home、slot、进程副作用前报错 |
| `timeoutMs` | `90000` | 等 `dsh web: http://...` 的时长 |
| `dshCli` | `DEFAULT_DSH_CLI` | 要 spawn 的 dsh 可执行文件 |
| `mockBaseURL` | `http://127.0.0.1:9/v1` | 注入的 mock provider 的 `baseURL`（指向 `dsh-llm-mock` 即可用） |
| `extraPatch` | — | 追加到 `cordis.patch.yml` 末尾的额外内容 |
| `keepHome` | `false` | 保留**自建**的临时 home（并登记为用户资产） |
| `maxParallel` | `defaultSlots()` | 槽容量；`0` = 不限 |
| `slotTimeoutMs` | `600000` | 等槽的超时 |

## ⚠️ home 的所有权（最容易踩的坑）

本库会删目录。传 `home` 之前先看这张表：

| 情形 | `stop()` / 失败时的行为 |
|---|---|
| 你**没有**传 `home`（库自建临时目录） | **删除** |
| 没传 `home`，但 `keepHome: true` | **保留**，并登记为用户资产 |
| **你传了 `home`** | 登记为用户资产，本库清理路径跳过 |

`createTempHome()` 创建的每个 home 都带 `.dsh-isolated-env-owner.json`。`safeRemoveHome()` 和默认 sweep 都要求有效 marker，不能因为目录名前缀相同就删除。无 marker 必须走显式 legacy 入口；损坏/不支持的 marker 永远失败关闭，不会被当成旧目录。legacy 模式同样保护已登记、活跃和含 `.git` 的目录，发现旧目录时也不会把它自动登记成永久用户资产。

`stop()` 直接返回 `safeRemoveHome()` 风格结果：实际删除为 `{ removed: true, ... }`，keep/user-home 为 `{ removed: false, skipped: true, reason }`，受保护删除失败为 `{ removed: false, error }`。即使 cleanup 抛错，也会在 `finally` 释放槽。`killActiveInstances()` 返回这些结果的数组；某个 child 的清理异常记录在该项，不阻断后续 child。启动失败仍保留原错误，汇总清理/释放异常，并尝试释放槽。

本库的 sweep 保护**跨进程有效**：路径会登记到 `%TEMP%/dsh-e2e-slots/user-homes.json`，每个进程的 `sweep()` 都读这个文件。登记和读取旧登记项时都会经 `realpath` 解析并再次校验；完整路径尚不存在时，解析最近存在的祖先，再拼接多级缺失尾部。因此 junction/符号链接别名保护的是真实目标；若 sweep 候选包含已登记的嵌套 home，也会跳过该候选。同进程登记串行执行；跨进程写入使用带 pid/token、超时和 stale 回收的原子目录锁，再经唯一临时文件 + `rename` 落盘。持久化失败会报给调用方，不再静默吞掉。比较前两边都会归一化（Windows 统一转小写）。

两个容易误解的细节：

- `startInstance` **只读 `opts.home`**，它**不读** `DSH_E2E_HOME` 环境变量。那个变量由调用方（如 `dsh-plugin-e2e`）读取后以 `home` 传入。
- `sweep()` 会把当前环境里的 `DSH_E2E_HOME` **和** `DSH_HOME` 也当成用户资产并顺手持久化，所以环境变量指向的 home 即使落在本库前缀下也受保护。

重新接线插件统一走 `removeTempLink(linkPath, profileRoot)`：先 `lstat`，只 unlink 已确认的 symlink/junction；普通文件和非空真实目录拒绝，旧空占位目录只 `rmdir`。目标必须严格位于 `allowedRoot` 内（默认系统临时根），不能是根目录本身。web 与 stdio 都传已校验的 profile 根，因此显式 stdio home 即使不在系统临时目录内也能接线，不降低默认边界。

## 全局并发闸门

并行或反复跑会把机器打满（CPU 峰值根因），所以 `startInstance` 一律经过全机 N 槽信号量。

- 槽目录：`%TEMP%/dsh-e2e-slots/`，每槽一个 `slot-<n>/`。靠 `mkdir` 的原子性抢占——这正是它**跨进程、跨 worktree、跨项目**生效的原因。
- 每槽有 `owner.json` = `{ pid, at, home, token }`。`home` 让**别的进程**里的 sweep 知道"这个槽正在用哪个 home，别删"；随机 token 标识槽代际。
- 容量：`DSH_E2E_MAX_PARALLEL` 若是有限的非负数就用它（所以 `0` = 不限），否则 `max(2, min(8, floor(cpus / 2)))`。
- 满了就排队（每 200ms 轮询）直到 `slotTimeoutMs`，然后抛错，错误里带上超时值和那个环境变量名。
- 死槽自愈：有效 owner 的 PID 确认死亡才回收；有效活 PID 不会因为时间戳旧而被抢。缺失/损坏 owner 只在目录 mtime 超过 60s 后回收。registry 锁也遵守同一活 PID 规则。
- release、`setHome`、stale 回收和创建失败清理都校验代际 token。删除先把属主目录原子 rename 到唯一旁路，再只递归删除旁路，旧操作不能删原槽路径上的新主人。registry 锁复用同一个 helper。
- 所有失败路径——建目录、seed、profile、link、patch、端口、spawn、就绪超时、提前退出——即使清理也失败也会尝试释放槽。`killActiveInstances()` 专门用来兜住"`startInstance` 还没返回就收到 SIGINT"这个窗口。

`acquireSlot` 选项：`{ slots = defaultSlots(), timeoutMs = 600000, pollMs = 200, home = null }`。`slots <= 0` 时不占 N 槽、并发不限，但仍会创建唯一 `slot-unlimited-*` owner 目录，并通过 `release.setHome(home)` 让 sweep 跳过活跃 home；`release()` 删除该独立目录。两种模式都提供 `release.slotDir` 和 `release.setHome(home)`。

## 清理残留

进程被强杀（`kill -9`、IDE 停进程、重启）时 `stop()` 不会执行，临时 home 就留下了。

```bash
npx dsh-isolated-env clean --dry-run                       # 预览有 marker 的 home
npx dsh-isolated-env clean                                 # 删除有 marker 的 home
npx dsh-isolated-env clean --older-than 60                 # 只删至少 60 分钟前且有 marker 的
npx dsh-isolated-env clean --legacy --dry-run              # 同时预览无 marker 的旧目录
npx dsh-isolated-env clean --legacy --yes --older-than 60  # 确认真删旧目录；年龄必须 >0
npx dsh-isolated-env slots                                 # 看槽占用 / 容量
npx dsh-isolated-env reset-slots                           # 只回收死槽/符合条件的无主槽
```

| 子命令 | 作用 |
|---|---|
| `clean [--older-than <分钟>] [--dry-run]` | 按年龄阈值清理有效 marker 的 home（省略即 `0`） |
| `clean --legacy --dry-run` | 同时预览符合条件的无 marker 旧目录；坏 marker 仍保留 |
| `clean --legacy --yes --older-than <分钟>` | 真删旧目录，必须同时显式确认并提供正年龄 |
| `slots` | 打印 `已用 / 容量`（不限时容量显示 `不限`） |
| `reset-slots` | 有活 PID 槽就拒绝；否则回收死槽和超龄无/坏 owner。绝不删除槽根、`user-homes.json`、registry 锁或 registry 临时文件 |

不带参数打印用法并退出 `2`；`--help` / `-h` 打印用法并退出 `0`。`clean` 遇到 `rm-failed` 或 `error` 会非零退出；预期 skip、dry-run 计划和 missing 不算失败。

`sweep()` 返回 `{ removed, wouldRemove, skipped, skippedReasons, freedBytes, dryRun }`。dry-run 时计划名单放进 `wouldRemove`，`removed` 保持为空、`freedBytes` 保持为 `0`；只有真实删除成功才计入 `removed`/`freedBytes`。跳过原因如下：

| 原因 | 含义 |
|---|---|
| `user-home` | 已登记的调用方 home，本库 sweep 跳过 |
| `in-use` | 本进程有活实例，或任一进程的活槽登记了该 home |
| `too-new` | 还没到 `olderThanMs` |
| `git-repository` | 含 `.git`，包括 legacy 模式在内都不删除 |
| `missing-owner-marker` | 无所有权 marker；除非显式 legacy，否则保留 |
| `invalid-owner-marker` | 损坏/不支持的 marker；永远保留 |
| `error` | `stat`/目录检查失败，CLI 非零退出 |
| `rm-failed` | 受保护删除失败，目录仍在磁盘上，CLI 非零退出 |

它只看以 `OWN_PREFIXES` 开头的目录名。前缀相同不等于有权删除，还必须有有效 ownership marker 或显式 legacy opt-in。DSH 自身的 `dsh-acl-*`、`dsh-spill-*`、`dsh-workspace-*`、`dsh-subprocess-*` 一律不碰。编程接口用 `sweep({ allowLegacyUnowned: true, olderThanMs })` 显式清理旧目录，默认关闭。

`sweep({ protectedHomes: [...] })` 只在本次调用中保护指定的真实目录，不写入 registry。plugin 目录即使是当前工作目录或其祖先，也可用它在本次 sweep 中局部跳过；CLI 传的是 plugin 目录本身。调用方同样应传需要保护的目录本身，不要故意传更上层的祖先或根目录。过宽的路径会让大范围候选被跳过；这是 fail-safe，但可能导致残留得不到清理。

## 前置要求

| 要求 | 值 |
|---|---|
| Node | **>= 22.15.0** |
| `engines.dsh` | `>= 0.2.2-rc.5` |
| `dshTestedOn` | `0.2.2-rc.5`、`0.2.3-alpha.2` |
| DSH 运行时 | 必需。设 `DSH_CLI`，或 PATH 上有 `dsh`。不需要 DSH 源码树 |

## 注意事项与坑

- **profile 那一步通常就是第一个报错点。** 没装 `dsh` 或 `DSH_CLI` 指错时会得到 `创建 profile 失败(code=...)`，并附上解析出的 CLI 路径和提示。Windows 桌面版一般在 `...\resources\runtime\cli\bin\dsh.cmd`。
- **`DSH_CLI` 必须是可执行的命令**，不是目录。Windows 上子进程经 `shell: true` 启动，所以 `.cmd` shim 可用。
- **mock provider 只负责让输入框可用**，它不是真模型；`mockBaseURL` 默认故意指向死端口 `http://127.0.0.1:9/v1`。需要脚本化回复就指向 `dsh-llm-mock`。
- **`freePort()` 是"先预留再释放"**，天生有竞态。它复用 `dsh-llm-mock` 的 Fetch bad-port 名单，最多重试 5 次，不返回禁用端口。要确定就显式传 `port`；显式禁用端口会在任何 home、slot、进程副作用前拒绝。
- **就绪信号是一个 stdout/stderr 正则**（`dsh web: <url>`）。如果 DSH 改了这行输出，实例会超时而不是快速失败——去看 `inst.log()`。
- **`keepHome: true` 也会把 home 登记为用户资产。** 否则下一次 `sweep()`——你的或别的进程的——就会把你特意留下的 home 当垃圾清掉。
- **`sweep()` 收毫秒（`olderThanMs`），CLI 收分钟**（`--older-than`）。这个名字是历史遗留，不改是因为改名属于破坏性变更。
- **每个实例独立 `DSH_HOME` + 独立端口**，多项目、并行跑互不污染。

## License

MIT
