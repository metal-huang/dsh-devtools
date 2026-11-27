// 消费者冒烟门禁：模拟"外部用户从 npm 装到这些包"，验证真实消费路径。
// 覆盖此前的盲区：包内 import 全绿但 require.resolve / bin / 真实 bench run 全废。
import {
  mkdtempSync,
  rmSync,
  readFileSync,
  existsSync,
  writeFileSync,
  mkdirSync,
  readdirSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { binEntries } from 'dsh-plugin-publish-check'
import { ROOT } from './lib.mjs'

const PKG_ROOT = join(ROOT, 'packages')
const packs = []
let failed = 0

function readPkg(name) {
  return JSON.parse(readFileSync(join(PKG_ROOT, name, 'package.json'), 'utf8'))
}

function fail(msg, detail) {
  failed += 1
  console.error(
    '✗ ' + msg + (detail ? '\n  ' + String(detail).split('\n').slice(0, 6).join('\n  ') : ''),
  )
}

function ok(msg) {
  console.log('✓ ' + msg)
}

/** spawnSync 超时只杀外层 shell；显式杀进程树，避免常驻 node 孙进程锁住临时目录。 */
function killTimedOutProcessTree(result) {
  if (!result?.pid) return
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(result.pid), '/T', '/F'], {
      stdio: 'ignore',
      shell: true,
    })
  } else {
    // 下面 spawnSync 使用 detached，pid 同时是进程组 id。
    try {
      process.kill(-result.pid, 'SIGKILL')
    } catch {}
  }
}

const names = readPkgNames()
function readPkgNames() {
  return readdirSync(PKG_ROOT, { withFileTypes: true })
    .filter((e) => e.isDirectory() && existsSync(join(PKG_ROOT, e.name, 'package.json')))
    .map((e) => e.name)
}

// ---- 1) 逐包 npm pack，检查 tarball 内容 ----
const tmp = mkdtempSync(join(tmpdir(), 'consumer-smoke-'))
try {
  for (const dirName of names) {
    const pkg = readPkg(dirName)
    const dir = join(PKG_ROOT, dirName)
    const r = spawnSync('npm', ['pack', '--json', '--pack-destination', tmp], {
      cwd: dir,
      encoding: 'utf8',
      shell: true,
    })
    if (r.status !== 0) {
      fail(`${pkg.name}: npm pack 失败`, r.stderr || r.stdout)
      continue
    }
    // 直接采用 npm 自己的文件清单，不再调用系统 tar。
    // 系统 tar 在 Windows 会把 D:\ 盘符当远程主机，在 CI/本地产生不同结果，属于门禁自身的假阴性来源。
    let report
    try {
      report = JSON.parse(r.stdout)[0]
    } catch (e) {
      fail(`${pkg.name}: 无法解析 npm pack --json`, e.message)
      continue
    }
    const tgz = report?.filename
    if (!tgz || !existsSync(join(tmp, tgz))) {
      fail(`${pkg.name}: 找不到 tarball`)
      continue
    }
    packs.push({ name: pkg.name, dirName, tgz: join(tmp, tgz), pkg })
    const packedPaths = new Set((report.files || []).map((f) => f.path))
    for (const [k, v] of Object.entries(pkg.bin || {})) {
      const want = String(v).replace(/^\.\//, '')
      if (!packedPaths.has(want)) fail(`${pkg.name}: bin "${k}" 未打进 tarball`, want)
    }
  }
  ok(`npm pack: ${packs.length}/${names.length} 个包成功`)

  // ---- 2) 装到独立项目，走真实消费者路径 ----
  const proj = join(tmp, 'consumer')
  mkdirSync(proj, { recursive: true })
  writeFileSync(
    join(proj, 'package.json'),
    JSON.stringify({ name: 'consumer', private: true, type: 'module' }, null, 2),
  )
  const install = spawnSync(
    'npm',
    ['install', '--no-audit', '--no-fund', ...packs.map((p) => p.tgz)],
    {
      cwd: proj,
      encoding: 'utf8',
      shell: true,
    },
  )
  if (install.status !== 0) {
    fail(`消费者安装 ${packs.length} 个 tarball 失败`, install.stderr || install.stdout)
  } else {
    ok(`消费者安装 ${packs.length} 个 tarball 成功`)

    // 2a) ESM import 全部包
    for (const p of packs) {
      const r = spawnSync(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          `import(${JSON.stringify(p.name)}).then(()=>console.log('OK'))`,
        ],
        { cwd: proj, encoding: 'utf8' },
      )
      if (r.status !== 0 || !(r.stdout || '').includes('OK')) {
        fail(`${p.name}: ESM import 失败`, r.stderr)
      }
    }
    ok('ESM import: 全部通过')

    // 2b) CJS require.resolve（此前 bench 就是死在这条路上）
    for (const p of packs) {
      const r = spawnSync(
        process.execPath,
        [
          '-e',
          `const {createRequire}=require('node:module');const r=createRequire(process.cwd()+'/x.js');try{r.resolve(${JSON.stringify(p.name)});console.log('OK')}catch(e){console.error(e.code);process.exit(1)}`,
        ],
        { cwd: proj, encoding: 'utf8' },
      )
      if (r.status !== 0) fail(`${p.name}: CJS require.resolve 失败`, r.stderr)
    }
    ok('CJS require.resolve: 全部通过')

    // 2c) 每个 bin（含多 bin 与字符串 bin）--help 都必须退出 0
    for (const p of packs) {
      for (const [binName] of binEntries(p.pkg)) {
        const binPath = join(
          proj,
          'node_modules',
          '.bin',
          binName + (process.platform === 'win32' ? '.cmd' : ''),
        )
        if (!existsSync(binPath)) {
          fail(`${p.name}: 安装后找不到 bin ${binName}`)
          continue
        }
        // --help 必须快速退出；若命令实际启动 server，超时就视为契约失败，而不是让门禁无限挂住。
        const r = spawnSync(binPath, ['--help'], {
          cwd: proj,
          encoding: 'utf8',
          shell: true,
          detached: process.platform !== 'win32',
          timeout: 15000,
        })
        if (r.error?.code === 'ETIMEDOUT') {
          killTimedOutProcessTree(r)
          fail(`${p.name}: ${binName} --help 超时（命令可能启动了常驻进程）`)
        } else if (r.status !== 0) {
          fail(`${p.name}: ${binName} --help 退出 ${r.status}`, r.stderr || r.stdout || r.error)
        }
      }
    }
    ok('bin --help: 全部退出 0')

    // 2d) 真实 bench run（不是 --dry-run）——此前盲区
    const benchBin = join(
      proj,
      'node_modules',
      '.bin',
      'dsh-plugin-bench' + (process.platform === 'win32' ? '.cmd' : ''),
    )
    if (existsSync(benchBin)) {
      // 造一个必然失败的 e2e 配置：只验证 bench 能定位到 e2e 并跑完（不要求 PASS）
      writeFileSync(
        join(proj, 'bench.config.mjs'),
        `export default { plugin: '.', spec: 'nope.spec.mjs', out: '.tmp/b', lane: 'http' }\n`,
      )
      const r = spawnSync(benchBin, ['run', '--config', 'bench.config.mjs', '--runs', '1'], {
        cwd: proj,
        encoding: 'utf8',
        shell: true,
        timeout: 180000,
      })
      const out = (r.stdout || '') + (r.stderr || '')
      if (/ERR_PACKAGE_PATH_NOT_EXPORTED|找不到 dsh-plugin-e2e/.test(out)) {
        fail('bench: 无法定位 dsh-plugin-e2e（消费者路径）', out)
      } else if (/^bench:|runs=/m.test(out)) {
        ok('bench: 真实 run 能定位 e2e 并执行')
      } else {
        fail('bench: 输出无法判定', out)
      }
    }
  }
} finally {
  // 即使清理失败也要保留原始失败摘要；EPERM 不能覆盖真正的断言结果。
  try {
    rmSync(tmp, { recursive: true, force: true })
  } catch (e) {
    console.error('⚠ 消费者冒烟临时目录清理失败（不影响上方判定）：' + e.message)
  }
}

console.log(failed ? `\nconsumer-smoke FAIL: ${failed} 项` : '\nconsumer-smoke ok')
process.exit(failed ? 1 : 0)
