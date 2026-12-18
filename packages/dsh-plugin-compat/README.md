# dsh-plugin-compat

English | [简体中文](./README.zh-CN.md)

Answer one question — **can the current DSH installation run these tools?** — plus the reusable version-detection, capability-fingerprint and profile/plugin file checks that other tools build on.

> Part of [**dsh-plugin-toolchain**](https://github.com/metal-huang/dsh-plugin-toolchain) — the 13-package testing, isolated runtime, benchmarking, and quality-gate toolchain for DeepSeek Harness (DSH) plugin authors.

| Stage | Packages |
|---|---|
| **Scaffold & Unit** | [dsh-plugin-scaffold-kit](https://www.npmjs.com/package/dsh-plugin-scaffold-kit) · [dsh-plugin-testkit](https://www.npmjs.com/package/dsh-plugin-testkit) |
| **Isolated E2E & UI** | [dsh-plugin-e2e](https://www.npmjs.com/package/dsh-plugin-e2e) · [dsh-isolated-env](https://www.npmjs.com/package/dsh-isolated-env) · [dsh-llm-mock](https://www.npmjs.com/package/dsh-llm-mock) · [dsh-plugin-ui-actions](https://www.npmjs.com/package/dsh-plugin-ui-actions) · [dsh-session-assert](https://www.npmjs.com/package/dsh-session-assert) |
| **Benchmark & Diagnose** | [dsh-plugin-bench](https://www.npmjs.com/package/dsh-plugin-bench) · **dsh-plugin-compat** *(this package)* · [dsh-plugin-diagnose](https://www.npmjs.com/package/dsh-plugin-diagnose) · [dsh-plugin-repro](https://www.npmjs.com/package/dsh-plugin-repro) |
| **Release & Gate** | [dsh-plugin-publish-check](https://www.npmjs.com/package/dsh-plugin-publish-check) · [dsh-plugin-gate-kit](https://www.npmjs.com/package/dsh-plugin-gate-kit) |

```bash
npx dsh-plugin-compat check
```

```text
compat check:
  DSH version = 0.2.2-rc.5   engines.dsh=>=0.2.2-rc.5
  testedOn    = 0.2.2-rc.5, 0.2.3-alpha.2
  verdict     = OK
  self-test   = ok (dump-config ok)

=== ✓ OK ===
```

## Install

```bash
npm i -D dsh-plugin-compat
```

**Node >= 22.15.0**. Needs a DSH runtime for anything that shells out to `dsh` (`engines.dsh`: `>=0.2.2-rc.5`, tested on `0.2.2-rc.5` and `0.2.3-alpha.2`).

## Quick start

```bash
# machine-readable, for scripts and CI
npx dsh-plugin-compat check --json

# against a specific CLI and profile
npx dsh-plugin-compat check --dsh "C:/path/to/dsh.cmd" --profile web
```

```js
import { compatCheck } from 'dsh-plugin-compat'

const r = compatCheck({ dshCli: 'dsh', profile: 'web' })
console.log(r.verdict, r.ok, r.version)
```

## CLI

```text
dsh-plugin-compat check [--dsh <cli>] [--profile web] [--json]
```

| Flag | Default | Meaning |
|---|---|---|
| `check` | implied | The only subcommand. Omitting it also defaults to `check` |
| `--dsh <cli>` | `DSH_CLI`, else `dsh.cmd` (Windows) / `dsh` | The dsh executable to probe |
| `--profile <name>` | `web` | Shipped profile template used for the self-test |
| `--json` | off | Print the raw result object instead of the summary |
| `--help`, `-h` | — | Print usage, exit `0` |

Exit codes: `0` = usable (`verdict` is `OK`/`WARN` **and** the self-test passed), `1` = not usable, `2` = usage error (unknown subcommand or unknown flag). An unknown flag is rejected before anything runs.

## Verdicts

The verdict comes from comparing the detected version against **this package's own** `package.json` — `engines.dsh` is the floor, `dshTestedOn` is the list of versions actually verified.

| Verdict | Condition | Meaning |
|---|---|---|
| `OK` | version is in `dshTestedOn` | Verified on exactly this version |
| `WARN` | `>= engines.dsh` floor but not listed in `dshTestedOn` | Newer/unlisted; expected to work, not verified |
| `UNSUPPORTED` | below the `engines.dsh` floor | Upgrade DSH |
| `UNKNOWN` | version probe failed or was unparseable | Cannot judge |

`ok` is stricter than the verdict: it also requires the **self-test** to pass. The self-test runs `dsh --profile <name> --dump-config` in a fresh temp `DSH_HOME`; it passes when that command produces output. So a `WARN` with a working self-test still exits `0`, while a `WARN` whose self-test fails exits `1`.

> `dshTestedOn` is a plain string match, not a range. A `0.2.2-rc.6` that fixes nothing relevant still reports `WARN` until it is added to the list.

## API

Everything below is exported from the package root.

| Export | Signature | Purpose |
|---|---|---|
| `compatCheck(opts?)` | `{ dshCli?, profile? }` | Full verdict: `{ dshCli, version, versionOk, enginesRange, testedOn, verdict, selfTest, ok }` |
| `detectVersion(dshCli)` | — | `{ dshCli, version, ok, firstStderrLine }` from `dsh --version` |
| `runDsh(dshCli, args, opts?)` | `opts`: `{ env?, cwd? }` | `{ status, stdout, stderr, error }`; always through a shell |
| `buildCmdline(dshCli, args)` | — | Fully quoted command line string (injection-safe) |
| `probeProfile(dshCli, profile?, opts?)` | `opts`: `{ keepHome? }` | Capability fingerprint of one profile |
| `fingerprint(opts?)` | `{ dshCli?, profile?, keepHome? }` | `{ dshCli, version, versionOk, profile, capabilities, signature }` |
| `compareFingerprints(fps)` | array of fingerprints | Diff report across versions |
| `extractWarnings(result)` | `runDsh` result | Array of `patch: entry ... not found` / `error:` lines |
| `compareVer(a, b)` | two parsed versions | `-1` / `0` / `1` |
| `readJson(path)` | — | Parsed JSON, or `null` on any failure |
| `runFileChecks(profileDir, opts?)` | `opts`: `{ plugin? }` | `{ profileDir, plugin, checks, issues, notes }` |

### `probeProfile` / `fingerprint` output

`probeProfile` creates a temp `DSH_HOME` (prefix `dsh-compat-`), makes `profiles/<name>/` inside it, then runs both dump commands and removes the home unless `keepHome: true`. With `DSH_E2E_DRY_RUN=1`, it does not remove the home: the returned `home` is the real retained path, `dryRun` is `true`, `cleanup` is `dry-run-kept`, and a `[cleanup][dry-run]` line reports that path.

| Field | Meaning |
|---|---|
| `profile` | The profile name probed |
| `home` | The retained temp path for `keepHome`/dry-run, or `'(temp, removed)'` |
| `dryRun` / `cleanup` | Dry-run state / `removed`, `kept`, `dry-run-kept`, or `failed`; on `failed`, `home` stays the real retained path |
| `dumpConfig` | `{ supported, exitCode, lines, sha, warnings }` |
| `dumpSchema` | `{ supported, exitCode, lines, sha }` |

`fingerprint` reduces this to `signature` = first 16 hex chars of `sha256(version|dumpConfig.sha|dumpSchema.sha)` — a cheap equality check for "same DSH, same capabilities".

`compareFingerprints(fps)` returns `{ count, signatures, allSameSignature, perVersion }`, with `perVersion` carrying `version`, `dumpLines`, `schemaLines`, `dumpExit`, `schemaExit`. It compares every entry against `fps[0]`. ⚠️ An empty array does **not** throw — it returns `{ count: 0, signatures: [], allSameSignature: true, perVersion: [] }`, because `Array.prototype.every` is vacuously true. `allSameSignature: true` therefore does not prove anything unless `count > 0`.

### `runFileChecks` — what it actually checks

Give it a profile directory (e.g. `~/.dsh/profiles/web`) and it walks each dependency, or just `opts.plugin` if given:

| Check | Status when it fails |
|---|---|
| Profile `package.json` readable | `bad` — and it returns immediately |
| Dependency declared in profile `dependencies` | `bad`, with the `dsh plugin ... add` fix |
| Installed under `node_modules/<name>` | `bad` |
| Symlink resolves (`realpathSync`) | `bad` — "dangling link". Note `existsSync` already follows links, so a fully dangling link is usually reported one row earlier as "not installed"; this branch catches the race where the target vanishes in between |
| Plugin `package.json` readable | `bad` |
| `dsh.bundle` declared | `warn` (libraries legitimately have none) |
| `dsh.bundle.patch` file exists | `bad` |
| `client.js` present when the package declares a client | `bad` — "UI will not show". Gated on `dsh.bundle` existing, then on `dsh.client` or `exports['./client']` being set (`exports['.']` is **not** a client signal). The artifact path is resolved by `clientEntryPath(pkg)` from the declared `exports['./client']` target (string / conditional object / array): pass when it exists, otherwise fall back to a root `client.js` (whether the declared path is missing or none is declared); the error detail points at the declared path. A package with **no** `dsh.bundle` is never checked, so plain libraries are safe. |

Each entry is `{ status, name, detail, fix }` with `status` in `ok` / `warn` / `bad`. `bad` names land in `issues`, `warn` names in `notes`.

## Notes and pitfalls

- **`dump-config-schema` returns RC=1 on 0.2.x while still printing valid output.** That is why `supported` is derived from "stdout is non-empty", never from the exit code. Do not "fix" this by checking `status === 0`.
- **Every call goes through `shell: true`**, because Windows `.cmd` shims cannot be spawned directly. `buildCmdline` quotes the executable *and* every argument, escaping `"` — that is what keeps `&`, `|`, `;`, `>` from being interpreted. Do not bypass it with your own `spawn`.
- **`runDsh` has a hard 120 s timeout** and does not throw on a non-zero exit; check `status` / `error`.
- **The self-test creates a real temp home and runs the real CLI**, so `check` costs a second or two, not milliseconds.
- **`runFileChecks` only inspects files.** It does not start DSH and cannot tell you whether a plugin's config is semantically correct — for that, read the `dump-config` warnings via `extractWarnings`.
- **The compat verdict is about this package's own manifest**, not your plugin's. `compatCheck` reads `dsh-plugin-compat`'s `package.json` to obtain `engines.dsh` / `dshTestedOn`; it does not look at the package you are developing.
- **Version comparison is a small hand-rolled semver**, sufficient for `0.x` floor checks (release > prerelease, numeric segments compared numerically). It is not a full semver implementation.

## License

MIT
