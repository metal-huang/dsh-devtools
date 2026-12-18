---
'dsh-plugin-publish-check': minor
'dsh-plugin-bench': minor
'dsh-plugin-compat': patch
'dsh-isolated-env': patch
---

- `dsh-plugin-publish-check`: fix `!` negation patterns in `package.json#files`, downgrade `./bin` prefix to warning, pass `--ignore-scripts` in `--pack`, and add zero-execution offline `audit` command (PE/ELF/Mach-O/WASM magic bytes, script executables, level-by-level BFS transitive install-script scan, bundled `node_modules`/`.map` checks).
- `dsh-plugin-bench`: add interleaved paired A/B execution (`--interleaved`), trimmed mean / stddev / IQR / paired significance stats, and host `loadavg` telemetry.
- `dsh-plugin-compat`: match `/error:/i` on `stderr` only to avoid YAML config false positives, and add DSH `0.3.0-rc.4` to `dshTestedOn`.
- `dsh-isolated-env`: preserve/restore owner marker across cleanup retries and protect live-PID temp homes during `sweep()`.
