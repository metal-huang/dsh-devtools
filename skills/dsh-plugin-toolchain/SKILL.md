---
name: dsh-plugin-toolchain
description: Audit DSH plugin packages before installation, create engineering-ready repositories, graduate .dsh-created-plugins prototypes, bootstrap tests, run isolated verification and benchmarks, or check release readiness. Use for plugin QA and distribution. For DSH APIs, implementation, live previews, installation, and activation, follow the official dsh-doc skill first.
---

# DSH Plugin Engineering & QA (`dsh-plugin-toolchain`)

## Cooperation with Official Create Mode (`dsh-doc`)

This skill complements — and **never replaces** — the official `dsh-doc` skill and DSH Create Mode:

- **Official `dsh-doc` + `cordis_inspect` + `plugin_manager`** own DSH runtime API discovery (Services, Events, Slots, Config schemas), live in-profile prototyping, and user-authorized installation/activation. Always follow `dsh-doc` first when designing or implementing DSH features.
- **`dsh-plugin-toolchain`** owns what `dsh-doc` does not cover:
  1. **Before installing (Stage 0)**: Zero-execution static security & supply-chain audit of third-party npm packages (`dsh_toolchain_audit_package` / `dsh-plugin-toolchain audit`).
  2. **After creating (Stage 2)**: Creating standalone engineering repos (`dsh-plugin-toolchain create`), graduating Create Mode prototypes from `.dsh-created-plugins/<id>` (`dsh-plugin-toolchain graduate`), and bootstrapping test/E2E tiers (`dsh-plugin-toolchain init`).
  3. **Before publishing (Stage 2–3)**: Isolated verification (`dsh-plugin-toolchain verify`), paired A/B latency benchmarking, compatibility/release checks (`dsh-plugin-toolchain compat`, `dsh-plugin-toolchain publish-check`, `dsh-plugin-toolchain preflight`), diagnostics (`dsh-plugin-toolchain diagnose`), and redacted repro bundles.

## Workflow Routing

| User Goal | Owner & Action |
|---|---|
| Ask about DSH APIs, slots, or build/install a live prototype | Follow official **`dsh-doc`** + `cordis_inspect` + `plugin_manager` |
| Inspect a community npm plugin before installing | Call `dsh_toolchain_audit_package` (`depsTree: true` for transitive hooks) or `npx dsh-plugin-toolchain audit <pkg>` |
| Turn a Create Mode prototype (`.dsh-created-plugins/<id>`) into a standalone repo | Plan via `dsh_toolchain_project_plan(action="graduate")` → user runs `npx dsh-plugin-toolchain graduate <id> --dir ./<dest>` |
| Create a new publish-ready plugin repo from scratch | Plan via `dsh_toolchain_project_plan(action="create")` → user runs `npx dsh-plugin-toolchain create <name> --template host-tool\|ui-panel\|fullstack` |
| Add tests / E2E / bench to an existing plugin repo | Plan via `dsh_toolchain_project_plan(action="init")` → user runs `npx dsh-plugin-toolchain init --dir . --profile minimal\|e2e` |
| Check structure, compat, preflight, or release readiness | Call `dsh_toolchain_compat` / `dsh_toolchain_publish_check` / `dsh_toolchain_preflight` |
| Diagnose an installed-but-inactive plugin | Call `dsh_toolchain_diagnose` (+ `cordis_inspect` when available) or `npx dsh-plugin-toolchain diagnose` |
| Run unit tests or isolated DSH load probe on a trusted repo | Inspect via `dsh_toolchain_verify_plan` → run `npx dsh-plugin-toolchain verify --dir . --unit --load` with explicit approval |
| Inspect installation tiers, package matrix, or install this skill | Run `npx dsh-plugin-toolchain tiers`, `npx dsh-plugin-toolchain matrix`, or `npx dsh-plugin-toolchain skill print` |

## Safety & Isolation Boundaries

1. **Static checks vs dynamic execution**:
   - `dsh-plugin-toolchain audit`, `dsh-plugin-toolchain compat`, `dsh-plugin-toolchain preflight`, `dsh-plugin-toolchain publish-check` (without `--pack`), and `dsh_toolchain_project_plan` / `dsh_toolchain_verify_plan` never execute target plugin code.
   - `dsh-plugin-toolchain verify --unit`, `--load`, `--e2e`, and `dsh-plugin-bench` execute target repository code. Only run them on trusted repositories with explicit user confirmation.
2. **Software state isolation ≠ OS security sandbox**:
   - `dsh-isolated-env` isolates temporary `DSH_HOME`, profiles, and loopback ports so automated runs never corrupt the user's real `~/.dsh`. Plugin code still executes with current OS user privileges; untrusted packages must be audited statically first and dynamically tested only inside an OS/VM sandbox.
3. **Never touch real `~/.dsh`** during automated verification or tests.
4. **Never write shell delete commands or `$home` assignments**: never run `Remove-Item`, `rm -rf`, or `rmdir /s` against temporary homes, and never assign `$home = ...` in PowerShell (read-only built-in variable collision). Cleanup is delegated to `safeRemoveHome`.
5. **Never publish or mutate live profiles implicitly**: official `plugin_manager` owns profile installs/approvals; npm publishing requires explicit user approval after `dsh-plugin-toolchain publish-check --dir . --pack`.

## Architecture & Installation Tiers

- **Host entry (`host`)**: `dsh plugin add dsh-plugin-toolchain` — pure-JS plugin (SkillProvider, 7 read-only Agent tools, official Plugins-page `Plugin Tools` tab & detail audit card, zero browser/native deps).
- **Pure-Node dev tier (`minimal`)**: `npx dsh-plugin-toolchain init --dir . --profile minimal` — testkit, isolated-env, llm-mock, session-assert, publish-check, gate-kit.
- **Browser E2E & bench tier (`e2e`)**: `npx dsh-plugin-toolchain init --dir . --profile e2e` — adds Playwright E2E runner, UI actions, and paired A/B bench on top of `minimal`.
