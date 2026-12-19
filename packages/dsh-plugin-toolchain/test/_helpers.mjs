import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runCli } from '../src/cli.mjs'

export async function withTempDir(prefix, fn) {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  try {
    return await fn(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

export async function captureCli(argv) {
  const out = []
  const err = []
  const code = await runCli(argv, {
    stdout: (s) => out.push(String(s)),
    stderr: (s) => err.push(String(s)),
  })
  return { code, stdout: out.join('\n'), stderr: err.join('\n') }
}
