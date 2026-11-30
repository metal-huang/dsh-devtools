---
"dsh-isolated-env": patch
"dsh-plugin-e2e": patch
---

加固运行时清理与并发所有权：槽和 home 登记锁使用随机代际 token 及原子旁路回收，活 PID 不再因旧时间戳被抢；`reset-slots` 只处理死槽/符合条件的无主槽，不再删除用户登记或 registry 锁。新建临时 home 写入所有权 marker，默认清理拒绝无/坏 marker，旧目录只能通过显式 legacy dry-run 或带正年龄的确认命令清理。插件链接只 unlink 已确认的 symlink/junction，空占位目录仅 rmdir，并支持 stdio 显式外部 home。`stop()`、`killActiveInstances()` 与 stdio home 清理返回直接清理结果；清理异常不再阻断槽释放或后续 child，`clean` 对真实读取/删除失败非零退出。`sweep({ protectedHomes })` 仅本次保护真实目录且不写 registry，CLI 传 plugin 本身；调用方应传需要保护的目录本身，勿故意传更上层祖先或根目录，以免大范围候选被跳过（fail-safe，但可能不清理）。

browser/http/stdio/desktop 四条 E2E 车道统一使用幂等 SIGINT/SIGTERM 收尾和清理账本，普通结束与信号退出复用同一清理路径；stdio 在资源创建前或创建中收到信号会中止后续启动，并回收已创建或在途资源。summary 在资源清理与 sweep 完成后统一写入，`cleanup` 记录各步骤结果，`cleanupErrors` 独立保留真实清理异常且不覆盖原 spec 错误。实例停止、mock/SDK/app 关闭、home 删除或 sweep 的真实失败会令 `summary.failed=true`，普通退出为 1（信号退出仍为 130/143）；user-home、in-use、too-new、unowned、legacy-unowned、dryRun、missing 等预期跳过不判为失败。
