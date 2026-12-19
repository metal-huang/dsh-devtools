import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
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

export function buildMockTarGz(fileMap) {
  const chunks = []
  for (const [entryPath, raw] of Object.entries(fileMap)) {
    const data = Buffer.isBuffer(raw) ? raw : Buffer.from(String(raw), 'utf8')
    const hdr = Buffer.alloc(512, 0)
    hdr.write(entryPath, 0, 100, 'utf8')
    hdr.write('0000644\0', 100, 8, 'ascii')
    hdr.write('0000000\0', 108, 8, 'ascii')
    hdr.write('0000000\0', 116, 8, 'ascii')
    hdr.write(`${data.length.toString(8).padStart(11, '0')}\0`, 124, 12, 'ascii')
    hdr.write('00000000000\0', 136, 12, 'ascii')
    hdr.fill(0x20, 148, 156)
    hdr[156] = 0x30
    hdr.write('ustar\0', 257, 6, 'ascii')
    hdr.write('00', 263, 2, 'ascii')
    let sum = 0
    for (let i = 0; i < 512; i += 1) sum += hdr[i]
    hdr.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'ascii')
    chunks.push(hdr, data)
    const pad = (512 - (data.length % 512)) % 512
    if (pad) chunks.push(Buffer.alloc(pad, 0))
  }
  chunks.push(Buffer.alloc(1024, 0))
  return gzipSync(Buffer.concat(chunks))
}

export function makeMockFetch({ packuments = {}, tarballs = {}, delayMs = 0 } = {}) {
  return async (url, init = {}) => {
    if (delayMs > 0) {
      await new Promise((resolve, reject) => {
        const t = setTimeout(resolve, delayMs)
        init.signal?.addEventListener(
          'abort',
          () => {
            clearTimeout(t)
            reject(
              init.signal.reason || Object.assign(new Error('aborted'), { name: 'AbortError' }),
            )
          },
          { once: true },
        )
      })
    }
    const u = String(url)
    if (Object.hasOwn(tarballs, u)) {
      const buf = tarballs[u]
      return {
        ok: true,
        status: 200,
        arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
      }
    }
    const pkgKey = decodeURIComponent(u.replace(/^https?:\/\/[^/]+\//, ''))
    if (Object.hasOwn(packuments, pkgKey)) {
      const body = packuments[pkgKey]
      return { ok: true, status: 200, json: async () => body }
    }
    return { ok: false, status: 404, json: async () => ({ error: 'not found' }) }
  }
}

export function writeFakeCli(dir, nameBase, jsBody) {
  const scriptPath = join(dir, `${nameBase}.mjs`)
  writeFileSync(scriptPath, jsBody, 'utf8')
  if (process.platform === 'win32') {
    const cmdPath = join(dir, `${nameBase}.cmd`)
    writeFileSync(cmdPath, `@echo off\r\n"${process.execPath}" "${scriptPath}" %*\r\n`, 'utf8')
    return cmdPath
  }
  const shPath = join(dir, `${nameBase}.sh`)
  writeFileSync(shPath, `#!/bin/sh\nexec "${process.execPath}" "${scriptPath}" "$@"\n`, 'utf8')
  chmodSync(shPath, 0o755)
  return shPath
}

export function writeStubDshCli(
  dir,
  nameBase,
  { version = '0.3.0-rc.4', dumpStdout = '{"ok":true}', dumpStderr = '', dumpExitCode = 0 } = {},
) {
  const jsBody = [
    'const args = process.argv.slice(2)',
    `if (args.includes('--version')) { process.stdout.write(${JSON.stringify(`${version}\n`)}); process.exit(0) }`,
    dumpStdout ? `process.stdout.write(${JSON.stringify(`${dumpStdout}\n`)})` : '',
    dumpStderr ? `process.stderr.write(${JSON.stringify(`${dumpStderr}\n`)})` : '',
    `process.exit(${Number(dumpExitCode)})`,
    '',
  ]
    .filter(Boolean)
    .join('\n')
  return writeFakeCli(dir, nameBase, jsBody)
}

export function buildCleanBundleFixture(pkgName, version = '1.0.0') {
  const pkg = {
    name: pkgName,
    version,
    license: 'MIT',
    type: 'module',
    exports: { '.': './src/index.mjs', './cordis.patch.yml': './cordis.patch.yml' },
    dsh: { bundle: { patch: './cordis.patch.yml' } },
    engines: { dsh: '>=0.2.2-rc.5', node: '>=22.15.0' },
    files: ['README.md', 'LICENSE', 'cordis.patch.yml', 'src/'],
  }
  const tgz = buildMockTarGz({
    'package/package.json': JSON.stringify(pkg),
    'package/README.md': `# ${pkgName}\n`,
    'package/LICENSE': 'MIT\n',
    'package/cordis.patch.yml': '- insert: []\n',
    'package/src/index.mjs': `export const name = ${JSON.stringify(pkgName)}\n`,
  })
  const baseName = pkgName.split('/').pop()
  const tarballUrl = `https://registry.npmjs.org/${pkgName}/-/${baseName}-${version}.tgz`
  return { pkg, tgz, tarballUrl }
}
