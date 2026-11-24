# dsh-isolated-env

Programmatic isolated DSH environment for development, testing and CI. One call starts a clean, throwaway DSH:

```js
import { startInstance } from 'dsh-isolated-env'

const inst = await startInstance({ plugin: '/abs/path/to/your/plugin' })
// inst.url  -> http://127.0.0.1:<port>/?token=...
// inst.stop() -> 关闭并清理（除非 keepHome）
```

What it does: temp `DSH_HOME` + a profile built from the shipped `web` template + plugin wiring (`junction` + `dsh.profile.bundles`) + an injected mock provider (so the composer is usable) + a seeded default workspace + `dsh web` + token URL capture.

Exports: `startInstance`, `freePort`, `seedWorkspace`, `mockPatch`, `DEFAULT_DSH_CLI`.

- Isolated per call (own `DSH_HOME` + random port) — safe for parallel / multi-project.
- Requires an installed DSH runtime: set `DSH_CLI` (or have `dsh` on PATH). No DSH source tree needed.
