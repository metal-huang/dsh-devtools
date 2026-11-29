---
"dsh-plugin-compat": patch
---

诊断探针清理 home 前校验其必须位于系统临时目录且带 `dsh-compat-` 前缀，拒绝危险路径并记录删除失败日志；`DSH_E2E_DRY_RUN=1` 时仍执行探针，但保留 home，并明确打印未删除的路径。
