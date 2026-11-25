---
"dsh-plugin-bench": patch
---

bench 加固（两版审查修复）：`--runs` 校验正整数（非法退出2）、无有效 summary 一律不算 pass、`--config` 缺值/未知/多余位置参数明确报错、支持 `--k=v`、baseline 提前校验且失败计入退出码、dry-run 校验 baseline。
