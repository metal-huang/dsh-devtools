---
"dsh-isolated-env": patch
---

stop() 在 Windows 上改为先 `taskkill /T` 再兜底 kill，并在删除自建 home 前等待进程句柄释放——修复真实 DSH 子进程/端口/home 残留（既有问题，最终验收发现）。文档与 backlog 同步对齐（desktop 驱动已实现、--json 纯 stdout、发布状态）。
