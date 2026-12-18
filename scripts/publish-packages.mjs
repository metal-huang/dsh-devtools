#!/usr/bin/env node
// 固定发布脚本：按 package.json 内部依赖做拓扑排序，依赖先发；带护栏与 dry-run/plan。
// 用法：
//   node scripts/publish-packages.mjs --plan       仅打印发布顺序与版本（不联网发布、不需登录）
//   node scripts/publish-packages.mjs --dry-run    逐包 npm publish --dry-run（不真发）
//   node scripts/publish-packages.mjs              真发布（需 npm login 或 NPM_TOKEN，且工作区干净、changeset 已消费）
// 选项：--registry=<url> --tag=<tag> --force --allow-dirty --no-tag
import { readdirSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

const ROOT = join(import.meta.dirname, '..')
const PKG_ROOT = join(ROOT, 'packages')
const argv = process.argv.slice(2)
const has = (f) => argv.includes(f)
const val = (n, d) => {
  const p = argv.find((a) => a.startsWith('--' + n + '='))
  return p ? p.slice(n.length + 3) : d
}
const PLAN = has('--plan')
const DRY = has('--dry-run')
const FORCE = has('--force')
const ALLOW_DIRTY = has('--allow-dirty')
const NO_TAG = has('--no-tag')
const REG = val('registry', process.env.DSH_PUBLISH_REGISTRY || 'https://registry.npmjs.org/')
const TAG = val('tag', 'latest')
const rootRepository =
  JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).repository?.url || ''
const OIDC_REPO =
  rootRepository.match(/github\.com[/:]([^/]+\/[^/]+?)(?:\.git)?$/)?.[1] || rootRepository

function readPkgs() {
  const out = {}
  for (const d of readdirSync(PKG_ROOT, { withFileTypes: true })) {
    if (!d.isDirectory()) continue
    const dir = join(PKG_ROOT, d.name)
    const p = join(dir, 'package.json')
    if (!existsSync(p)) continue
    const j = JSON.parse(readFileSync(p, 'utf8'))
    const deps = Object.keys(j.dependencies || {}).filter((n) => n.startsWith('dsh-'))
    // private 包不该被 npm publish（npm 会拒绝并触发 fail-fast 中断整批）。
    // 标出来，后面排序时剔除；changesets privatePackages.version 仍会 bump 它，但不能发。
    out[j.name] = { name: j.name, version: j.version, deps, dir, private: j.private === true }
  }
  return out
}

/** 拓扑排序：依赖先发；有环直接报错（发布顺序不确定就不发）。 */
export function topoOrder(pkgs) {
  const names = Object.keys(pkgs)
  const done = new Set()
  const order = []
  while (order.length < names.length) {
    let progressed = false
    for (const n of names) {
      if (done.has(n)) continue
      if (pkgs[n].deps.every((d) => !pkgs[d] || done.has(d))) {
        order.push(n)
        done.add(n)
        progressed = true
      }
    }
    if (!progressed)
      throw new Error(
        '内部依赖有环，无法确定发布顺序: ' + names.filter((n) => !done.has(n)).join(', '),
      )
  }
  return order
}

function npm(args, opts = {}) {
  return spawnSync('npm', args, { cwd: ROOT, encoding: 'utf8', shell: true, ...opts })
}

// ---- 护栏 ----
if (!ALLOW_DIRTY) {
  // CI 上 npm ci 会给 bin 文件加可执行位（100644->100755），git 视为 modified 但内容没变。
  // 这种 mode-only 变化不该阻断发布；真正的内容修改仍要拦。
  // 做法：先看 porcelain 是否非空，再用 `git diff`（默认忽略 mode-only 除非 core.fileMode）判断内容差异。
  const st = spawnSync('git', ['status', '--porcelain'], { cwd: ROOT, encoding: 'utf8' })
  if ((st.stdout || '').trim()) {
    // 用 -c core.fileMode=false 再看一次：若忽略执行位后干净，则只是 npm 加的 +x，放行。
    const contentDiff = spawnSync('git', ['-c', 'core.fileMode=false', 'status', '--porcelain'], {
      cwd: ROOT,
      encoding: 'utf8',
    })
    if ((contentDiff.stdout || '').trim()) {
      console.error('✗ 工作区不干净，先提交再发布（或 --allow-dirty 跳过）：\n' + st.stdout.trim())
      process.exit(1)
    }
    console.log('  · 工作区仅有执行位变化（npm 给 bin 加 +x），忽略并继续。')
  }
}
const pending = readdirSync(join(ROOT, '.changeset')).filter(
  (f) => f.endsWith('.md') && f !== 'README.md',
)
if (pending.length && !PLAN && !DRY) {
  console.error(
    '✗ 还有未消费 changeset：' + pending.join(', ') + '\n  先 `pnpm exec changeset version` 再发布',
  )
  process.exit(1)
}

const pkgs = readPkgs()
// 剔除 private 包：它们会被 changesets 版本化但不能 npm publish。
for (const n of Object.keys(pkgs)) {
  if (pkgs[n].private) {
    console.log(`  ⏭ ${n} 是 private，跳过发布`)
    delete pkgs[n]
  }
}
let order
try {
  order = topoOrder(pkgs)
} catch (e) {
  console.error('✗ ' + e.message)
  process.exit(1)
}

console.log(
  `发布顺序（依赖先发，共 ${order.length} 个）；registry=${REG} tag=${TAG}${PLAN ? ' [plan]' : DRY ? ' [dry-run]' : ''}`,
)
order.forEach((n, i) => console.log(`  ${String(i + 1).padStart(2)}. ${n}@${pkgs[n].version}`))

if (PLAN) {
  console.log('\n[plan] 未联网、未发布。')
  process.exit(0)
}

// ---- 认证 ----
// CI 里 npm 读的是 .npmrc 的 //registry/:_authToken（setup-node 用 NODE_AUTH_TOKEN 写进去），
// 未必有 NPM_TOKEN 环境变量。所以：whoami 成功就放行；失败再看 token 类环境变量；
// 都没有则用 CI 标志判断（GitHub Actions 里失败会由 npm publish 自己报错，不再提前退出）。
if (!DRY) {
  const who = npm(['whoami', '--registry', REG])
  if (who.status !== 0) {
    const hasTokenEnv = Boolean(
      process.env.NODE_AUTH_TOKEN || process.env.NPM_TOKEN || process.env.npm_config__authToken,
    )
    if (hasTokenEnv) {
      console.log('npm whoami 失败，但检测到 token 环境变量，继续（由 npm publish 自身校验）。')
    } else if (process.env.CI) {
      console.log('CI 环境且 whoami 失败，继续尝试（token 可能只写在 .npmrc 里）。')
    } else {
      console.error(
        '✗ 未登录 npm 且未设置 NODE_AUTH_TOKEN/NPM_TOKEN。先 `npm login` 或设置 token（registry=' +
          REG +
          '）',
      )
      process.exit(1)
    }
  }
}

// ---- 逐包按序发布 ----
let failed = 0
for (const n of order) {
  const p = pkgs[n]
  if (!FORCE && !DRY) {
    // 真实发布按已发布版本续发；dry-run 必须逐包执行 npm publish --dry-run，
    // 不能因为 npm view 发现当前版本已存在而把整批演练跳过。
    // 注意：Trusted Publishing(OIDC) 下 npm view 可能因未认证失败，
    // 此时 status!==0 不代表"未发布"，不能据此判断——失败就交给 npm publish 自己报"版本已存在"。
    const seen = npm(['view', `${n}@${p.version}`, 'version', '--registry', REG, '--silent'])
    const out = (seen.stdout || '').trim()
    if (seen.status === 0 && out && out !== 'undefined') {
      console.log(`  ↷ ${n}@${p.version} 已存在，跳过`)
      continue
    }
    if (seen.status !== 0 && process.env.CI) {
      console.log(`  · ${n}@${p.version} 无法确认是否已发布（OIDC/未认证），尝试发布`)
    }
  }
  const args = ['publish', '--registry', REG, '--access', 'public', '--tag', TAG]
  if (DRY) {
    // npm 的 dry-run 仍会联网拒绝已发布版本；--force 只在这个分支关闭该冲突检查，
    // 与 --dry-run 一起传入，保证逐包完成打包演练且绝不真发布。
    args.push('--dry-run', '--force')
  }
  console.log(`\n▶ ${n}@${p.version}`)
  // prerelease 版本（含 -rc/-beta 等）不该顶到 latest，否则用户 npm install 会拿到预发布版。
  if (/-/.test(p.version) && TAG === 'latest') {
    console.error(
      `✗ ${n}@${p.version} 是 prerelease，拒绝用 latest 标签发布；请用 --tag=next 或 --tag=rc`,
    )
    failed = 1
    break
  }
  const r = spawnSync('npm', args, { cwd: p.dir, stdio: 'inherit', shell: true })
  if (r.status !== 0) {
    console.error(`✗ ${n}@${p.version} 发布失败，已停止（后续依赖它的包不再发布）`)
    if (process.env.ACTIONS_ID_TOKEN_REQUEST_URL) {
      // OIDC 下 E404/ENEEDAUTH 多半不是网络问题，而是该包的 trusted publisher 没配或字段不匹配。
      console.error(
        `  若上面是 E404/ENEEDAUTH：打开 https://www.npmjs.com/package/${n}/access ，\n` +
          `  确认 Trusted Publisher = ${OIDC_REPO}，workflow=release.yml，且允许 npm publish。\n` +
          '  不要凭页面侧边栏的 Repository 链接判断已配置；必须看 Trusted Publisher 区块。',
      )
    }
    failed = 1
    break
  }
}
if (failed) process.exit(1)

function failTag(step, recovery) {
  console.error(`✗ ${step}：npm 包可能已发布，但 tag 未完成。${recovery}`)
  process.exit(1)
}

if (!DRY && !NO_TAG) {
  if (process.env.CI) {
    // CI 里 changeset tag 打在 runner 本地，job 结束即丢失、GitHub 上没有任何 tag，
    // 日志却显示"完成"造成误解。这里直接推送 tag 到远端（release.yml 已有 contents: write）。
    console.log('\n▶ 打 git tag 并推送（CI）')
    spawnSync('git', ['config', 'user.name', 'github-actions[bot]'], {
      cwd: ROOT,
      stdio: 'inherit',
    })
    spawnSync('git', ['config', 'user.email', 'github-actions[bot]@users.noreply.github.com'], {
      cwd: ROOT,
      stdio: 'inherit',
    })
    const t = spawnSync('pnpm', ['exec', 'changeset', 'tag'], {
      cwd: ROOT,
      stdio: 'inherit',
      shell: true,
    })
    if (t.status !== 0) {
      failTag('changeset tag 失败', '请检查版本与现有 tag，手动补齐后再推送。')
    }
    const push = spawnSync('git', ['push', 'origin', '--tags'], {
      cwd: ROOT,
      stdio: 'inherit',
      shell: true,
    })
    if (push.status !== 0) {
      failTag('tag 推送失败', '请检查远端 tag，手动执行 git push origin --tags。')
    }
  } else {
    console.log('\n▶ 打 git tag（changeset tag）')
    const t = spawnSync('pnpm', ['exec', 'changeset', 'tag'], {
      cwd: ROOT,
      stdio: 'inherit',
      shell: true,
    })
    if (t.status !== 0) {
      failTag('changeset tag 失败', '请检查版本与现有 tag 后手动补齐。')
    }
  }
}
console.log(DRY ? '\n[dry-run] 全部通过（未真发）。' : '\n✓ 发布流程完成。')
