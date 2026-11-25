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

发布准备（审计第 1/3 项，用户选 A 全公开）：13 个包 `private:false` + 补 `repository`（github.com/metal-huang/dsh-devtools，directory=packages/<name>）+ `publishConfig.access=public`。**仅元数据准备，未执行 npm publish。**
