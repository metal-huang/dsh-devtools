# dsh-isolated-env

English | [简体中文](./README.zh-CN.md)

Start a **throwaway, fully isolated DSH environment** from one function call: a temp `DSH_HOME`, a profile generated from the shipped `web` template, your plugin wired in, a mock model so the composer works, a seeded workspace, and the token URL of a running `dsh web`.

> Part of [**dsh-plugin-toolchain**](https://github.com/metal-huang/dsh-plugin-toolchain) — the 13-package testing, isolated runtime, benchmarking, and quality-gate toolchain for DeepSeek Harness (DSH) plugin authors.

| Stage | Packages |
|---|---|
| **Scaffold & Unit** | [dsh-plugin-scaffold-kit](https://www.npmjs.com/package/dsh-plugin-scaffold-kit) · [dsh-plugin-testkit](https://www.npmjs.com/package/dsh-plugin-testkit) |
| **Isolated E2E & UI** | [dsh-plugin-e2e](https://www.npmjs.com/package/dsh-plugin-e2e) · **dsh-isolated-env** *(this package)* · [dsh-llm-mock](https://www.npmjs.com/package/dsh-llm-mock) · [dsh-plugin-ui-actions](https://www.npmjs.com/package/dsh-plugin-ui-actions) · [dsh-session-assert](https://www.npmjs.com/package/dsh-session-assert) |
| **Benchmark & Diagnose** | [dsh-plugin-bench](https://www.npmjs.com/package/dsh-plugin-bench) · [dsh-plugin-compat](https://www.npmjs.com/package/dsh-plugin-compat) · [dsh-plugin-diagnose](https://www.npmjs.com/package/dsh-plugin-diagnose) · [dsh-plugin-repro](https://www.npmjs.com/package/dsh-plugin-repro) |
| **Release & Gate** | [dsh-plugin-publish-check](https://www.npmjs.com/package/dsh-plugin-publish-check) · [dsh-plugin-gate-kit](https://www.npmjs.com/package/dsh-plugin-gate-kit) |

```js
import { startInstance } from 'dsh-isolated-env'

const inst = await startInstance({ plugin: '/abs/path/to/your/plugin' })
console.log(inst.url)      // http://127.0.0.1:<port>/?token=...
await inst.stop()          // kills the child, removes the temp home it created
```

## Install

```bash
npm i -D dsh-isolated-env
```

Requires an **installed DSH runtime** (no DSH source tree) and **Node >= 22.15.0**:

```bash
export DSH_CLI=/path/to/dsh        # or just have dsh / dsh.cmd on PATH
```

## Quick start

```js
import { startInstance } from 'dsh-isolated-env'

const inst = await startInstance({
  plugin: '/abs/path/to/my-plugin',   // required: dir with package.json + dsh.bundle
  timeoutMs: 120000,                  // default 90000
})

try {
  // inst.url      -> open this in a browser (already carries the auth token)
  // inst.dshHome  -> the DSH_HOME this instance used
  // inst.port     -> the loopback port
  // inst.log()    -> everything the child process printed so far
  console.log(inst.url)
} finally {
  await inst.stop()
}
```

## What `startInstance` actually does

In order, and every step is undone on failure:

1. Acquires a **global concurrency slot** (see below) — before creating anything, so a queue timeout never leaves an orphan home.
2. Creates the home: `mkdtemp(%TEMP%/dsh-isolated-env-tmptest-<kind>-*)` (`<kind>` such as `web`/`stdio`) and writes `.dsh-isolated-env-owner.json` (format version, random UUID, creation time, package name/version), or uses your `home` verbatim.
3. Seeds a default workspace (`<home>/storages/workspace.json`) — a fresh home has none, and without one the composer stays disabled.
4. Generates the profile from the shipped template: `dsh --profile <name> --from-default-profile web --dump-config`. **Skipped** when `<home>/profiles/<name>/package.json` already exists, so a pre-warmed home is reused.
5. Wires your plugin: a `junction` (Windows) / `dir` symlink (POSIX) into `<profile>/node_modules/<pkg.name>`, plus `dependencies` and `dsh.profile.bundles` in the profile's `package.json`.
6. Writes `cordis.patch.yml`: a mock provider (`llm-pi-ai`, model `mock/echo`) and `agent-default-model` pointing at it, then appends `extraPatch` if given.
7. Picks a port (`opts.port` or a reserved-then-released loopback port) and spawns `dsh --profile <name> --no-open --port <port>`, scraping stdout/stderr for `dsh web: http://...`.

## API

All of these are real named exports of the package root (`./src/index.mjs`).

| Export | Purpose |
|---|---|
| `startInstance(opts)` | Start one instance; resolves to `{ url, dshHome, port, stop, log }`; `stop()` returns a cleanup result |
| `freePort()` | Reserve a loopback port, release it, and return it; skip Fetch bad ports (at most 5 probes) |
| `seedWorkspace(home)` | Write a default `workspace.json` (no-op if one exists) |
| `mockPatch(baseURL)` | The `cordis.patch.yml` text for the mock provider |
| `DEFAULT_DSH_CLI` | `DSH_CLI` env, else `dsh.cmd` on Windows / `dsh` elsewhere |
| `acquireSlot(opts)` | Take one global concurrency slot; resolves to an async `release()` |
| `defaultSlots()` | Default slot capacity (CPU-derived 2–8; `DSH_E2E_MAX_PARALLEL` overrides) |
| `resetSlots()` | Reclaim only dead/eligible orphan `slot-*` entries; return `{ existed, dir, scanned, reclaimed, retained }` |
| `createTempHome(kind)` | Create a temporary home and its ownership marker |
| `safeRemoveHome(dir, opts)` | Remove a marked home; legacy directories require explicit `allowLegacyUnowned: true` |
| `removeTempLink(linkPath, allowedRoot?)` | Unlink a confirmed symlink/junction (or `rmdir` an empty placeholder) strictly inside the root |
| `sweep(opts)` | Remove marked leftover temp homes matching this library's prefixes |
| `registerUserHome(home)` | Register a user asset that this library's cross-process sweep skips |
| `killChild(child)` | Kill a child (process tree on Windows, process group on POSIX) |
| `killActiveInstances(opts)` | Kill every child this process started; return one cleanup result per child |
| `shouldRemoveHome({ ownHome, keepHome })` | `ownHome && !keepHome` — the deletion predicate |
| `OWN_PREFIXES` | The two library-owned temporary-home prefixes |

## `startInstance` options

All eleven, with the defaults read from the source:

| Option | Default | Meaning |
|---|---|---|
| `plugin` | **required** | Target plugin directory; its `package.json` `name` is what gets linked |
| `home` | self-created temp dir | Explicit `DSH_HOME`; registered and skipped by this library's cleanup |
| `profileName` | `'e2e'` | Profile name (also the directory under `profiles/`) |
| `port` | random | Fixed port; normally leave unset. Fetch bad ports such as `6566` fail before home, slot, or process side effects |
| `timeoutMs` | `90000` | How long to wait for `dsh web: http://...` |
| `dshCli` | `DEFAULT_DSH_CLI` | The dsh executable to spawn |
| `mockBaseURL` | `http://127.0.0.1:9/v1` | `baseURL` of the injected mock provider (point it at `dsh-llm-mock`) |
| `extraPatch` | — | Extra text appended to `cordis.patch.yml` |
| `keepHome` | `false` | Keep the **self-created** temp home (and register it as a user asset) |
| `maxParallel` | `defaultSlots()` | Slot capacity; `0` = unlimited |
| `slotTimeoutMs` | `600000` | How long to wait for a slot |

## ⚠️ Home ownership (the trap that bites people)

This library deletes directories. Read this table before passing `home`:

| Situation | On `stop()` / on failure |
|---|---|
| You did **not** pass `home` (library created a temp dir) | **Deleted** |
| You did not pass `home`, but `keepHome: true` | **Kept**, and registered as a user asset |
| **You passed `home`** | Registered as a user asset and skipped by this library's cleanup |

Every home returned by `createTempHome()` carries `.dsh-isolated-env-owner.json`. `safeRemoveHome()` and the default sweep require a valid marker, so a matching name alone never authorizes deletion. A missing marker requires the explicit legacy option; a corrupt/unsupported marker always fails closed and is never treated as legacy. Registered, active, and `.git`-containing directories remain protected in legacy mode too, and legacy discovery never registers them as permanent user assets.

`stop()` returns the direct `safeRemoveHome()`-style result: `{ removed: true, ... }` after deletion, `{ removed: false, skipped: true, reason }` for a kept/user home, or `{ removed: false, error }` after a guarded removal failure. It releases its slot in `finally`, even when cleanup throws. `killActiveInstances()` returns an array of these results; one child's cleanup error is recorded in its item and does not stop later children. Startup failures still throw the original error, aggregate any cleanup/release errors, and attempt slot release.

This library's sweep protection holds **across processes**: the path is registered in `%TEMP%/dsh-e2e-slots/user-homes.json`, and every `sweep()` reads that file. Paths are canonicalized with `realpath` and checked again, both when registering and when reading older registry entries. If the full path does not exist, the nearest existing ancestor is resolved and the missing tail is reattached, including multiple missing levels. A junction/symlink alias therefore protects its real target, and sweep also skips a candidate that contains a registered home. Same-process registrations are serialized; cross-process writes use an atomic lock directory with pid/token ownership, timeout and stale recovery, plus a unique temp file and `rename`. Persistence failures are reported to the caller instead of being silently ignored. Paths are normalized (lowercased on Windows) before comparison.

Two precision notes:

- `startInstance` itself only reads `opts.home`. It does **not** read the `DSH_E2E_HOME` environment variable — that variable is consumed by callers such as `dsh-plugin-e2e`, which pass it in as `home`.
- `sweep()` additionally treats the current `DSH_E2E_HOME` **and** `DSH_HOME` values as user assets and persists them on the spot, so an env-var home is protected even if it sits under this library's own prefixes.

Plugin relinking uses `removeTempLink(linkPath, profileRoot)`: it calls `lstat` first, only unlinks a confirmed symlink/junction, rejects ordinary files and non-empty real directories, and uses `rmdir` only for an empty legacy placeholder. The target must be strictly inside `allowedRoot` (the system temp root by default), never the root itself. Both web and stdio wiring pass their validated profile root, so a caller-provided stdio home outside the system temp directory works without weakening the default boundary.

## Global concurrency gate

Parallel or repeated runs saturate the machine (the CPU-spike root cause), so `startInstance` always goes through a machine-wide N-slot semaphore.

- Slot directory: `%TEMP%/dsh-e2e-slots/`, one `slot-<n>/` each. A slot is taken by `mkdir`, which is atomic — that is what makes it work **across processes, worktrees and projects**.
- Each slot holds `owner.json` = `{ pid, at, home, token }`. `home` lets a sweeping process in *another* process recognize "this slot is using that home, don't delete it"; the random token is the slot generation.
- Capacity: `DSH_E2E_MAX_PARALLEL` if set to a finite non-negative number (so `0` = unlimited), else `max(2, min(8, floor(cpus / 2)))`.
- Full means queueing (poll every 200 ms) until `slotTimeoutMs`, then a thrown error naming the timeout and the env var.
- Dead slots self-heal: if a valid owner's pid is gone the directory is reclaimed; a valid live pid is never stolen merely because its timestamp is old. A missing/corrupt owner is reclaimed only once its directory mtime is older than 60 s. The registry lock follows the same live-pid rule.
- Release, `setHome`, stale reclaim and creation-failure cleanup check the generation token. Removal first renames the owned directory to a unique aside path and recursively deletes only that aside path, so an old operation cannot remove the new owner at the original slot path. The registry lock uses the same helper.
- Every failure path — mkdir, seed, profile, link, patch, port, spawn, readiness timeout, early exit — attempts to release the slot even if cleanup also fails. `killActiveInstances()` exists for the window where `startInstance` has not returned yet and a SIGINT arrives.

`acquireSlot` options: `{ slots = defaultSlots(), timeoutMs = 600000, pollMs = 200, home = null }`. With `slots <= 0`, concurrency is unlimited and no N-slot is occupied, but the call still creates a unique `slot-unlimited-*` owner directory with `release.setHome(home)` so sweep can protect the active home; `release()` removes that unique directory. Both modes expose `release.slotDir` and `release.setHome(home)`.

## Cleaning up leftovers

If the process is force-killed (`kill -9`, IDE stop, reboot), `stop()` never runs and a temp home is left behind.

```bash
npx dsh-isolated-env clean --dry-run                       # preview marked homes
npx dsh-isolated-env clean                                 # remove marked homes
npx dsh-isolated-env clean --older-than 60                 # only marked homes at least 60 minutes old
npx dsh-isolated-env clean --legacy --dry-run              # also preview unmarked legacy homes
npx dsh-isolated-env clean --legacy --yes --older-than 60  # confirmed legacy removal; age must be > 0
npx dsh-isolated-env slots                                 # slot usage / capacity
npx dsh-isolated-env reset-slots                           # reclaim only dead/eligible orphan slots
```

| Subcommand | Effect |
|---|---|
| `clean [--older-than <minutes>] [--dry-run]` | `sweep()` for valid-marker homes with that age threshold (`0` if omitted) |
| `clean --legacy --dry-run` | Preview eligible unmarked legacy directories too; corrupt markers remain skipped |
| `clean --legacy --yes --older-than <minutes>` | Actually remove legacy directories; requires both confirmation and a positive age |
| `slots` | Prints `used / capacity` (capacity shows `不限` when unlimited) |
| `reset-slots` | Refuses if any slot has a live pid; otherwise reclaims dead slots and age-eligible missing/corrupt owners. Never removes the slot root, `user-homes.json`, registry lock, or registry temp files. |

No arguments prints the usage and exits `2`; `--help` / `-h` prints it and exits `0`. `clean` exits non-zero when any candidate reports `rm-failed` or `error`; expected skips, dry-run plans, and missing paths are not failures.

`sweep()` returns `{ removed, wouldRemove, skipped, skippedReasons, freedBytes, dryRun }`. On a dry run, planned names go into `wouldRemove`, `removed` stays empty, and `freedBytes` stays `0`; only a real successful deletion changes `removed`/`freedBytes`. Skip reasons are:

| Reason | Meaning |
|---|---|
| `user-home` | A registered caller-provided home, skipped by this library's sweep |
| `in-use` | A live instance in this process, or a home registered by a live slot in any process |
| `too-new` | Younger than `olderThanMs` |
| `git-repository` | Contains `.git`; never removed by sweep, including legacy mode |
| `missing-owner-marker` | No ownership marker; retained unless legacy mode was explicitly enabled |
| `invalid-owner-marker` | Corrupt/unsupported marker; always retained |
| `error` | `stat`/directory inspection failed; makes the CLI exit non-zero |
| `rm-failed` | The guarded removal failed; the path remains on disk and the CLI exits non-zero |

It only ever looks at names starting with `OWN_PREFIXES`. Prefix matching alone is not deletion authority: a valid ownership marker or explicit legacy opt-in is also required. DSH's own `dsh-acl-*`, `dsh-spill-*`, `dsh-workspace-*`, `dsh-subprocess-*` directories are never touched. Programmatic legacy sweep uses `sweep({ allowLegacyUnowned: true, olderThanMs })`; it is off by default.

`sweep({ protectedHomes: [...] })` protects the specified real directories for that call only and never writes them to the registry. It can locally protect a plugin directory that equals, or is an ancestor of, the current working directory; the CLI passes the plugin directory itself. Callers should likewise pass the exact directory that needs protection, not deliberately choose a higher ancestor or filesystem root. An unnecessarily broad path can make a large set of candidates skip cleanup; this fails safe, but can leave leftovers behind.

## Requirements

| Requirement | Value |
|---|---|
| Node | **>= 22.15.0** |
| `engines.dsh` | `>= 0.2.2-rc.5` |
| `dshTestedOn` | `0.2.2-rc.5`, `0.2.3-alpha.2` |
| DSH runtime | Required. Set `DSH_CLI`, or have `dsh` on `PATH`. No DSH source tree needed. |

## Notes and pitfalls

- **The profile step is the usual first failure.** If `dsh` is missing or `DSH_CLI` is wrong you get `创建 profile 失败(code=...)` plus the resolved CLI path and a hint. Windows desktop builds usually live at `...\resources\runtime\cli\bin\dsh.cmd`.
- **`DSH_CLI` must be a runnable command**, not a directory. On Windows the child is spawned through `shell: true`, so a `.cmd` shim works.
- **The mock provider only unlocks the composer.** It is not a real model; `mockBaseURL` defaults to `http://127.0.0.1:9/v1` (a dead port) on purpose. Point it at `dsh-llm-mock` if you need scripted replies.
- **`freePort()` is reserve-then-release**, so it is inherently racy. It reuses `dsh-llm-mock`'s Fetch bad-port list and retries at most 5 times rather than returning a blocked port. Pass `port` when you need certainty; an explicit bad port is rejected before any home, slot, or process side effect.
- **The readiness signal is a stdout/stderr regex** (`dsh web: <url>`). If DSH changes that line the instance will time out, not fail fast — check `inst.log()`.
- **`keepHome: true` also registers the home as a user asset.** Otherwise the very next `sweep()` — yours or another process's — would treat a home you deliberately kept as garbage.
- **`sweep()` takes milliseconds (`olderThanMs`), the CLI takes minutes** (`--older-than`). The name is a historical artifact; it is not being renamed because that would be a breaking change.
- **Each instance gets its own `DSH_HOME` and port**, so projects and parallel runs do not contaminate each other.

## License

MIT
