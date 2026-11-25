---
"dsh-isolated-env": patch
"dsh-llm-mock": patch
"dsh-plugin-ui-actions": patch
"dsh-plugin-e2e": patch
"dsh-plugin-compat": patch
"dsh-plugin-diagnose": patch
"dsh-plugin-publish-check": patch
"dsh-plugin-gate-kit": patch
"dsh-plugin-scaffold-kit": patch
"dsh-plugin-testkit": patch
"dsh-plugin-bench": patch
"dsh-plugin-repro": patch
"dsh-session-assert": patch
---

发布/CI 修复：13 包 publishConfig 增 `registry: https://registry.npmjs.org/`（避免本机 npmmirror 镜像发布）、补 `engines.dsh`+`dshTestedOn`；`dsh-plugin-publish-check` 识别库/工具包（无 dsh.bundle 不再误报，client 仅按 `./client` 判定）；CI 增自举 e2e job（scaffold→build→e2e）。
