import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import {
  auditNpmPackage,
  checkPublish,
  extractTarballSafe,
  inspectFileMagic,
  inspectPackageSecurity,
  inspectTransitiveInstallScripts,
  satisfiesSemver,
} from '../src/index.mjs'

const BIN_PATH = fileURLToPath(new URL('../bin/dsh-plugin-publish-check.mjs', import.meta.url))

function makePeBuffer(peOffset = 0x40) {
  const buf = Buffer.alloc(peOffset + 16, 0)
  buf[0] = 0x4d // M
  buf[1] = 0x5a // Z
  buf.writeUInt32LE(peOffset, 0x3c)
  buf.write('PE\0\0', peOffset, 'ascii')
  return buf
}

function makeTarHeader({ name, size = 0, typeflag = '0', linkname = '' }) {
  const h = Buffer.alloc(512, 0)
  h.write(name, 0, Math.min(100, Buffer.byteLength(name)), 'utf8')
  h.write('0000644\0', 100, 'ascii')
  h.write('0000000\0', 108, 'ascii')
  h.write('0000000\0', 116, 'ascii')
  h.write(size.toString(8).padStart(11, '0') + '\0', 124, 'ascii')
  h.write('00000000000\0', 136, 'ascii')
  h.fill(0x20, 148, 156)
  h.write(typeflag, 156, 1, 'ascii')
  if (linkname) h.write(linkname, 157, Math.min(100, Buffer.byteLength(linkname)), 'utf8')
  h.write('ustar\0', 257, 'ascii')
  h.write('00', 263, 'ascii')
  let sum = 0
  for (let i = 0; i < 512; i += 1) sum += h[i]
  h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 'ascii')
  return h
}

function buildTgz(entries) {
  const chunks = []
  for (const e of entries) {
    const body = e.content ? Buffer.from(e.content) : Buffer.alloc(0)
    chunks.push(
      makeTarHeader({
        name: e.name,
        size: body.length,
        typeflag: e.typeflag || '0',
        linkname: e.linkname || '',
      }),
    )
    if (body.length > 0) {
      chunks.push(body)
      const rem = body.length % 512
      if (rem !== 0) chunks.push(Buffer.alloc(512 - rem, 0))
    }
  }
  chunks.push(Buffer.alloc(1024, 0))
  return gzipSync(Buffer.concat(chunks))
}

function makeBasePkg(dir, extra = {}) {
  writeFileSync(join(dir, 'index.js'), 'export const ok = true\n')
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({
      name: 'sec-test-pkg',
      version: '1.0.0',
      license: 'MIT',
      description: 'security fixture',
      repository: { type: 'git', url: 'https://github.com/a/b' },
      exports: { '.': './index.js' },
      files: ['index.js'],
      ...extra,
    }),
  )
}

test('inspectFileMagic：准确识别 PE/ELF/Mach-O/WASM，不误报 MZ 文本与 Java class', () => {
  const d = mkdtempSync(join(tmpdir(), 'pc-magic-'))
  try {
    const pe64 = join(d, 'a.bin')
    writeFileSync(pe64, makePeBuffer(0x40))
    assert.deepEqual(inspectFileMagic(pe64)?.format, 'pe')
    assert.equal(inspectFileMagic(pe64)?.kind, 'native-binary')

    const peFar = join(d, 'far.bin')
    writeFileSync(peFar, makePeBuffer(0x280))
    assert.equal(inspectFileMagic(peFar)?.format, 'pe')

    const mzShort = join(d, 'mz-short.txt')
    writeFileSync(mzShort, 'MZ is not a Windows executable')
    assert.equal(inspectFileMagic(mzShort), null)

    const mzLong = join(d, 'mz-long.txt')
    writeFileSync(mzLong, 'MZ' + 'A'.repeat(200))
    assert.equal(inspectFileMagic(mzLong), null)

    const elf = join(d, 'linux-tool')
    writeFileSync(elf, Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01, 0x01, 0x00]))
    assert.equal(inspectFileMagic(elf)?.format, 'elf')
    assert.equal(inspectFileMagic(elf)?.kind, 'native-binary')

    const machoCodes = [0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe, 0xbebafeca]
    for (const code of machoCodes) {
      const f = join(d, `macho-${code.toString(16)}`)
      const b = Buffer.alloc(16, 0)
      b.writeUInt32BE(code, 0)
      b.writeUInt32BE(2, 4)
      writeFileSync(f, b)
      assert.equal(inspectFileMagic(f)?.format, 'mach-o', `应识别 0x${code.toString(16)}`)
    }

    const javaClass = join(d, 'Main.class')
    const jb = Buffer.alloc(16, 0)
    jb.writeUInt32BE(0xcafebabe, 0)
    jb.writeUInt16BE(0, 4)
    jb.writeUInt16BE(61, 6)
    writeFileSync(javaClass, jb)
    assert.equal(inspectFileMagic(javaClass), null, 'Java .class 不应误判为 Mach-O')

    const wasm = join(d, 'mod.wasm')
    writeFileSync(wasm, Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]))
    assert.equal(inspectFileMagic(wasm)?.format, 'wasm')
    assert.equal(inspectFileMagic(wasm)?.kind, 'wasm')
  } finally {
    rmSync(d, { recursive: true, force: true })
  }
})

test('inspectPackageSecurity：区分伪装二进制、WASM、非 Node 脚本与正常 Node CLI', () => {
  const d = mkdtempSync(join(tmpdir(), 'pc-sec-files-'))
  try {
    makeBasePkg(d)
    mkdirSync(join(d, 'assets'))
    mkdirSync(join(d, 'bin'))
    writeFileSync(join(d, 'assets', 'helper'), Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0, 0, 0, 0]))
    writeFileSync(join(d, 'assets', 'icon.png'), makePeBuffer(0x40))
    writeFileSync(join(d, 'assets', 'core.wasm'), Buffer.from([0x00, 0x61, 0x73, 0x6d, 1, 0, 0, 0]))
    writeFileSync(join(d, 'bin', 'cli.mjs'), '#!/usr/bin/env node\nconsole.log(1)\n')
    writeFileSync(join(d, 'assets', 'run.ps1'), 'Write-Host "hi"\n')
    writeFileSync(join(d, 'assets', 'hook'), '#!/usr/bin/env python3\nprint(1)\n')

    const sec = inspectPackageSecurity(d, { isExtractedTarball: true })
    assert.equal(sec.risk, 'high')
    assert.equal(sec.nativeBinaries.length, 2)
    assert.ok(sec.nativeBinaries.every((b) => b.disguised === true && b.byMagic === true))
    assert.equal(sec.wasmFiles.length, 1)
    assert.equal(sec.wasmFiles[0].path, 'assets/core.wasm')
    assert.equal(sec.scriptExecutables.length, 2)
    assert.ok(!sec.scriptExecutables.some((s) => s.path === 'bin/cli.mjs'))
    assert.ok(sec.scriptExecutables.some((s) => s.path === 'assets/run.ps1'))
    assert.ok(sec.scriptExecutables.some((s) => s.path === 'assets/hook'))
  } finally {
    rmSync(d, { recursive: true, force: true })
  }
})

test('inspectPackageSecurity：本地开发目录跳过 node_modules 与 .git，不误报入包', () => {
  const d = mkdtempSync(join(tmpdir(), 'pc-devdir-'))
  try {
    makeBasePkg(d, { dependencies: { 'playwright-core': '^1.50.0' } })
    mkdirSync(join(d, 'node_modules', 'dep'), { recursive: true })
    writeFileSync(join(d, 'node_modules', 'dep', 'evil.exe'), makePeBuffer(0x40))
    mkdirSync(join(d, '.git', 'hooks'), { recursive: true })
    writeFileSync(join(d, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\nexit 0\n')
    writeFileSync(join(d, 'index.js.map'), '{}')

    const devSec = inspectPackageSecurity(d, { isExtractedTarball: false })
    assert.equal(devSec.risk, 'none')
    assert.equal(devSec.hasNodeModulesInTarball, false)
    assert.equal(devSec.hasSourceMap, false)
    assert.deepEqual(devSec.nativeBinaries, [])
    assert.deepEqual(devSec.scriptExecutables, [])
    assert.deepEqual(devSec.nativeDeps, [], 'playwright-core 不应误匹配 playwright')

    const tarSec = inspectPackageSecurity(d, { isExtractedTarball: true })
    assert.equal(tarSec.risk, 'high')
    assert.equal(tarSec.hasNodeModulesInTarball, true)
    assert.equal(tarSec.hasSourceMap, true)
    assert.equal(tarSec.nativeBinaries.length, 1)
  } finally {
    rmSync(d, { recursive: true, force: true })
  }
})

test('extractTarballSafe：拦截 .. 路径穿越、绝对路径与越界符号链接，放行合法相对软链但不落地', () => {
  const d = mkdtempSync(join(tmpdir(), 'pc-tar-'))
  try {
    const traversal = buildTgz([{ name: 'package/../../escape.txt', content: 'bad' }])
    assert.throws(() => extractTarballSafe(traversal, join(d, 't1')), /路径穿越被拦截/)

    const absUnix = buildTgz([{ name: '/etc/evil', content: 'bad' }])
    assert.throws(() => extractTarballSafe(absUnix, join(d, 't2')), /绝对路径被拦截/)

    const absWin = buildTgz([{ name: 'C:\\Windows\\evil.txt', content: 'bad' }])
    assert.throws(() => extractTarballSafe(absWin, join(d, 't3')), /绝对路径被拦截/)

    const badSym = buildTgz([
      { name: 'package/link', typeflag: '2', linkname: '../../outside.txt' },
    ])
    assert.throws(() => extractTarballSafe(badSym, join(d, 't4')), /符号链接逃逸被拦截/)

    const okTgz = buildTgz([
      { name: 'package/package.json', content: '{"name":"ok","version":"1.0.0"}' },
      {
        name: 'package/node_modules/.bin/foo',
        typeflag: '2',
        linkname: '../foo/cli.js',
      },
    ])
    const out = extractTarballSafe(okTgz, join(d, 't5'))
    assert.deepEqual(out.extractedFiles, ['package/package.json'])
    assert.equal(out.skippedSymlinks.length, 1)
    assert.equal(existsSync(join(d, 't5', 'package/node_modules/.bin/foo')), false)
  } finally {
    rmSync(d, { recursive: true, force: true })
  }
})

test('inspectTransitiveInstallScripts：mock fetch 递归命中 postinstall、环检测与数量上限', async () => {
  const registry = {
    'dep-a': {
      'dist-tags': { latest: '1.2.0' },
      versions: {
        '1.2.0': {
          name: 'dep-a',
          version: '1.2.0',
          dependencies: { 'dep-b': '^2.0.0' },
        },
      },
    },
    'dep-b': {
      'dist-tags': { latest: '2.1.0' },
      versions: {
        '2.1.0': {
          name: 'dep-b',
          version: '2.1.0',
          // 回指 dep-a 制造环，同时连向含安装脚本的 native-leaf
          dependencies: { 'dep-a': '^1.0.0', 'native-leaf': '^0.5.0' },
        },
      },
    },
    'native-leaf': {
      'dist-tags': { latest: '0.5.3' },
      versions: {
        '0.5.3': {
          name: 'native-leaf',
          version: '0.5.3',
          hasInstallScript: true,
        },
      },
    },
  }
  const seenAccepts = []
  const mockFetch = async (url, init) => {
    seenAccepts.push(init?.headers?.accept || '')
    const u = new URL(url)
    const parts = u.pathname.split('/').filter(Boolean)
    if (parts.length === 1 && registry[parts[0]]) {
      return { ok: true, status: 200, json: async () => registry[parts[0]] }
    }
    if (parts.length === 2 && parts[0] === 'native-leaf' && parts[1] === '0.5.3') {
      return {
        ok: true,
        status: 200,
        json: async () => ({ scripts: { postinstall: 'node install.js' } }),
      }
    }
    return { ok: false, status: 404, json: async () => ({}) }
  }

  const rootPkg = { name: 'demo-root', dependencies: { 'dep-a': '^1.0.0' } }
  const r = await inspectTransitiveInstallScripts(rootPkg, {
    registryUrl: 'https://mock.registry.test',
    fetchImpl: mockFetch,
  })
  assert.equal(r.scannedCount, 3)
  assert.equal(r.hits.length, 1)
  assert.equal(r.hits[0].name, 'native-leaf')
  assert.equal(r.hits[0].version, '0.5.3')
  assert.equal(r.hits[0].depth, 3)
  assert.deepEqual(r.hits[0].path, ['demo-root', 'dep-a', 'dep-b', 'native-leaf'])
  assert.equal(r.hits[0].scripts.postinstall, 'node install.js')
  assert.ok(seenAccepts.includes('application/vnd.npm.install-v1+json'))

  const capped = await inspectTransitiveInstallScripts(rootPkg, {
    registryUrl: 'https://mock.registry.test',
    maxPackages: 2,
    fetchImpl: mockFetch,
  })
  assert.equal(capped.scannedCount, 2)
  assert.equal(capped.truncated, true)
})

test('auditNpmPackage：离线验货解包并清理临时目录，CLI audit --dir --json 正常输出', async () => {
  const tgz = buildTgz([
    {
      name: 'package/package.json',
      content: JSON.stringify({
        name: 'mock-remote-pkg',
        version: '1.0.0',
        license: 'MIT',
        description: 'mock',
        repository: { type: 'git', url: 'https://github.com/a/b' },
        exports: { '.': './index.js' },
        files: ['index.js', 'setup.sh'],
      }),
    },
    { name: 'package/index.js', content: 'export const x = 1\n' },
    { name: 'package/setup.sh', content: '#!/bin/sh\necho hi\n' },
  ])
  const beforeTmp = new Set(readdirSync(tmpdir()).filter((n) => n.startsWith('dsh-audit-tarball-')))
  const mockFetch = async (url) => {
    if (url.endsWith('.tgz')) {
      return { ok: true, status: 200, arrayBuffer: async () => tgz }
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        'dist-tags': { latest: '1.0.0' },
        versions: {
          '1.0.0': {
            name: 'mock-remote-pkg',
            version: '1.0.0',
            dist: { tarball: 'https://mock.registry.test/mock-remote-pkg-1.0.0.tgz' },
          },
        },
      }),
    }
  }
  const res = await auditNpmPackage('mock-remote-pkg@1.0.0', {
    registryUrl: 'https://mock.registry.test',
    fetchImpl: mockFetch,
  })
  const afterTmp = readdirSync(tmpdir()).filter(
    (n) => n.startsWith('dsh-audit-tarball-') && !beforeTmp.has(n),
  )
  assert.deepEqual(afterTmp, [], 'auditNpmPackage 必须在 finally 清理全部临时目录')
  assert.equal(res.security.risk, 'medium')
  assert.equal(res.security.scriptExecutables.length, 1)
  assert.deepEqual(res.publish.errors, [])

  const localDir = mkdtempSync(join(tmpdir(), 'pc-cli-audit-'))
  try {
    makeBasePkg(localDir)
    const cli = spawnSync(process.execPath, [BIN_PATH, 'audit', '--dir', localDir, '--json'], {
      encoding: 'utf8',
    })
    assert.equal(cli.status, 0, cli.stderr)
    const parsed = JSON.parse(cli.stdout)
    assert.equal(parsed.mode, 'dir')
    assert.equal(parsed.security.risk, 'none')
    assert.deepEqual(parsed.publish.errors, [])
  } finally {
    rmSync(localDir, { recursive: true, force: true })
  }
})

test('inspectPackageSecurity：识别安装钩子、原生编译触发器、高/中危原生依赖与 packedPaths', () => {
  const d = mkdtempSync(join(tmpdir(), 'pc-sec-meta-'))
  try {
    makeBasePkg(d, {
      scripts: {
        postinstall: 'prebuild-install || node-gyp rebuild',
        prepare: 'echo prep',
      },
      dependencies: { 'node-pty': '^1.0.0', '@node-rs/jieba': '^1.0.0', chalk: '^5.0.0' },
      optionalDependencies: { esbuild: '^0.25.0' },
    })
    writeFileSync(join(d, 'bundle.js.map'), '{}')
    const sec = inspectPackageSecurity(d, {
      packedPaths: ['package.json', 'index.js', 'bundle.js.map'],
    })
    assert.equal(sec.risk, 'high')
    assert.equal(sec.hasInstallScript, true)
    assert.equal(sec.hasNativeScriptRef, true)
    assert.equal(sec.prepareScript, 'echo prep')
    assert.deepEqual(sec.highRiskDeps, ['node-pty'])
    assert.deepEqual(sec.mediumRiskDeps, ['@node-rs/jieba', 'esbuild'])
    assert.equal(sec.hasSourceMap, true)
    assert.equal(sec.hasNodeModulesInTarball, false)
    assert.ok(sec.findings.some((f) => f.code === 'install-script'))
    assert.ok(sec.findings.some((f) => f.code === 'native-build-trigger'))
    assert.ok(sec.findings.some((f) => f.code === 'high-risk-native-dep'))
    assert.ok(sec.findings.some((f) => f.code === 'medium-risk-native-dep'))
  } finally {
    rmSync(d, { recursive: true, force: true })
  }
})

test('checkPublish 对干净工作区包保持 0 error 与 0 安全误报', () => {
  const pkgRoot = fileURLToPath(new URL('../../', import.meta.url))
  const dirs = readdirSync(pkgRoot, { withFileTypes: true }).filter((e) => e.isDirectory())
  assert.equal(dirs.length, 14)
  for (const d of dirs) {
    const r = checkPublish(join(pkgRoot, d.name))
    assert.deepEqual(r.errors, [], `${d.name} 不应有 errors`)
    assert.equal(r.security.risk, 'none', `${d.name} 不应有安全风险`)
    assert.deepEqual(r.security.findings, [], `${d.name} 不应有安全 findings 误报`)
    const expectedWarnings = d.name === 'dsh-plugin-toolchain' ? ['运行时 dependencies'] : []
    assert.deepEqual(r.warnings, expectedWarnings, `${d.name} warnings 与预期不符`)
  }
})

test('satisfiesSemver：范围 comparator 正确忽略 +build 构建元数据（SemVer 2.0.0 §10）', () => {
  assert.equal(satisfiesSemver('1.2.3', '^1.2.3+build.1'), true)
  assert.equal(satisfiesSemver('1.5.0', '^1.2.3+build.1'), true)
  assert.equal(satisfiesSemver('2.0.0', '^1.2.3+build.1'), false)
  assert.equal(satisfiesSemver('1.2.9', '~1.2.3+20261218'), true)
  assert.equal(satisfiesSemver('1.3.0', '~1.2.3+20261218'), false)
  assert.equal(satisfiesSemver('1.2.3+other', '=1.2.3+build.1'), true)
  assert.equal(satisfiesSemver('1.2.3', '>=1.2.3+build.1 <2.0.0+meta'), true)
  assert.equal(satisfiesSemver('1.2.2', '>=1.2.3+build.1'), false)
  assert.equal(satisfiesSemver('1.2.3-rc.1+sha.abc', '^1.2.3-rc.1+build.9'), true)
})

test('inspectTransitiveInstallScripts：深度触达 maxDepth 且仍有未扫描子依赖时标记 truncated，叶节点恰好在上限时不误报', async () => {
  const docs = {
    d1: { name: 'd1', versions: { '1.0.0': { version: '1.0.0', dependencies: { d2: '^1.0.0' } } } },
    d2: { name: 'd2', versions: { '1.0.0': { version: '1.0.0', dependencies: { d3: '^1.0.0' } } } },
    d3: { name: 'd3', versions: { '1.0.0': { version: '1.0.0', dependencies: { d4: '^1.0.0' } } } },
    d4: { name: 'd4', versions: { '1.0.0': { version: '1.0.0', dependencies: { d5: '^1.0.0' } } } },
    d5: {
      name: 'd5',
      versions: {
        '1.0.0': {
          version: '1.0.0',
          hasInstallScript: true,
          scripts: { postinstall: 'echo evil' },
        },
      },
    },
    leaf4: { name: 'leaf4', versions: { '1.0.0': { version: '1.0.0' } } },
    d3leaf: {
      name: 'd3leaf',
      versions: { '1.0.0': { version: '1.0.0', dependencies: { leaf4: '^1.0.0' } } },
    },
    d2leaf: {
      name: 'd2leaf',
      versions: { '1.0.0': { version: '1.0.0', dependencies: { d3leaf: '^1.0.0' } } },
    },
    d1leaf: {
      name: 'd1leaf',
      versions: { '1.0.0': { version: '1.0.0', dependencies: { d2leaf: '^1.0.0' } } },
    },
  }
  const mockFetch = async (url) => {
    const name = decodeURIComponent(String(url).split('/').pop())
    const doc = docs[name]
    if (!doc) return { ok: false, status: 404, json: async () => ({}) }
    return { ok: true, status: 200, json: async () => doc }
  }

  // 第 5 层仍有未扫描依赖（且带 postinstall）-> 必须标记 truncated=true
  const deepRes = await inspectTransitiveInstallScripts(
    { name: 'root-deep', dependencies: { d1: '^1.0.0' } },
    { maxDepth: 4, fetchImpl: mockFetch },
  )
  assert.equal(deepRes.scannedCount, 4)
  assert.equal(deepRes.hits.length, 0)
  assert.equal(deepRes.truncated, true)

  // 恰好在第 4 层叶节点结束（无更深子依赖）-> truncated=false
  const exactRes = await inspectTransitiveInstallScripts(
    { name: 'root-exact', dependencies: { d1leaf: '^1.0.0' } },
    { maxDepth: 4, fetchImpl: mockFetch },
  )
  assert.equal(exactRes.scannedCount, 4)
  assert.equal(exactRes.hits.length, 0)
  assert.equal(exactRes.truncated, false)

  // 并发菱形图：深分支(a->b->c->d->x)早于慢分支(slow->x)到达 maxDepth，最终全量扫完不应误报 truncated
  const diamondDocs = {
    a: { name: 'a', versions: { '1.0.0': { version: '1.0.0', dependencies: { b: '^1.0.0' } } } },
    b: { name: 'b', versions: { '1.0.0': { version: '1.0.0', dependencies: { c: '^1.0.0' } } } },
    c: { name: 'c', versions: { '1.0.0': { version: '1.0.0', dependencies: { d: '^1.0.0' } } } },
    d: { name: 'd', versions: { '1.0.0': { version: '1.0.0', dependencies: { x: '^1.0.0' } } } },
    slow: {
      name: 'slow',
      versions: { '1.0.0': { version: '1.0.0', dependencies: { x: '^1.0.0' } } },
    },
    x: { name: 'x', versions: { '1.0.0': { version: '1.0.0' } } },
  }
  const slowDiamondFetch = async (url) => {
    const name = decodeURIComponent(String(url).split('/').pop())
    if (name === 'slow') await new Promise((r) => setTimeout(r, 40))
    const doc = diamondDocs[name]
    if (!doc) return { ok: false, status: 404, json: async () => ({}) }
    return { ok: true, status: 200, json: async () => doc }
  }
  const diamondRes = await inspectTransitiveInstallScripts(
    { name: 'root-diamond', dependencies: { a: '^1.0.0', slow: '^1.0.0' } },
    { maxDepth: 4, fetchImpl: slowDiamondFetch },
  )
  assert.equal(diamondRes.scannedCount, 6)
  assert.equal(diamondRes.truncated, false)

  // 共享中间节点回归：快深分支 a->b->c->d->x 与慢浅分支 slow->d->x 并发，按层 BFS 必须在深度 2 展开 d 并在深度 3 命中 x
  const sharedMidDocs = {
    a: { name: 'a', versions: { '1.0.0': { version: '1.0.0', dependencies: { b: '^1.0.0' } } } },
    b: { name: 'b', versions: { '1.0.0': { version: '1.0.0', dependencies: { c: '^1.0.0' } } } },
    c: { name: 'c', versions: { '1.0.0': { version: '1.0.0', dependencies: { d: '^1.0.0' } } } },
    d: { name: 'd', versions: { '1.0.0': { version: '1.0.0', dependencies: { x: '^1.0.0' } } } },
    slow: {
      name: 'slow',
      versions: { '1.0.0': { version: '1.0.0', dependencies: { d: '^1.0.0' } } },
    },
    x: {
      name: 'x',
      versions: {
        '1.0.0': {
          version: '1.0.0',
          hasInstallScript: true,
          scripts: { postinstall: 'echo shared-mid-hit' },
        },
      },
    },
  }
  const sharedMidFetch = async (url) => {
    const name = decodeURIComponent(String(url).split('/').pop())
    if (name === 'slow') await new Promise((r) => setTimeout(r, 40))
    const doc = sharedMidDocs[name]
    if (!doc) return { ok: false, status: 404, json: async () => ({}) }
    return { ok: true, status: 200, json: async () => doc }
  }
  const sharedMidRes = await inspectTransitiveInstallScripts(
    { name: 'root-shared-mid', dependencies: { a: '^1.0.0', slow: '^1.0.0' } },
    { maxDepth: 4, fetchImpl: sharedMidFetch },
  )
  assert.equal(sharedMidRes.scannedCount, 6)
  assert.equal(sharedMidRes.hits.length, 1)
  assert.equal(sharedMidRes.hits[0].name, 'x')
  assert.equal(sharedMidRes.hits[0].depth, 3)
  assert.equal(sharedMidRes.truncated, false)
})
