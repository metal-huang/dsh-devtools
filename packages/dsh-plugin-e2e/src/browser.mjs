// Playwright 薄封装：只做"插件无关"的通用动作，供各插件 spec 复用。
import { chromium } from 'playwright-core'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join } from 'node:path'

export async function launchBrowser(opts = {}) {
  const launch = { headless: opts.headless !== false, chromiumSandbox: false }
  // channel 未给 / 'chromium' / 'bundled' → 用 Playwright 自带 chromium（Linux/CI）；'msedge' → 系统 Edge。
  if (opts.channel && opts.channel !== 'chromium' && opts.channel !== 'bundled') launch.channel = opts.channel
  const browser = await chromium.launch(launch)
  const context = await browser.newContext({ viewport: opts.viewport || { width: 1440, height: 900 } })
  const page = await context.newPage()
  return { browser, context, page }
}

/** 关掉首启的「预览版说明」引导弹窗（背景会 inert）；没有就跳过。 */
export async function dismissOnboarding(page) {
  const cont = page.locator('button', { hasText: /继续|Continue|Got it|知道了/i })
  if (await cont.count()) {
    try {
      await cont.first().click({ timeout: 4000 })
      await page.waitForTimeout(800)
    } catch {}
  }
}

/** 写 localStorage 开关（插件设置多以 localStorage 存）。 */
export async function enableSetting(page, key, value) {
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [key, String(value)])
}

/** 拦某个 POST 请求并返回固定 JSON（浏览器层 mock，避免真模型）。 */
export async function mockPost(page, pattern, body, status = 200) {
  await page.route(pattern, (route) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }),
  )
}

/** 在主输入框键入草稿（Lexical contenteditable）。 */
export async function typeDraft(page, text) {
  const ed = page.locator('[contenteditable="true"]').first()
  await ed.click()
  await page.keyboard.type(text)
  await page.waitForTimeout(600)
}

/** 点带某 data-* 属性的按钮（如 data-dsh-prompt-wit）。 */
export async function clickAttr(page, attr) {
  await page.locator(`[${attr}]`).first().click({ force: true })
  await page.waitForTimeout(1200)
}

/** 取两个元素相对几何（left/width 差、垂直间距）。 */
export async function rects(page, prevSel, cardSel) {
  return page.evaluate(
    ([ps, cs]) => {
      const p = document.querySelector(ps)
      const c = document.querySelector(cs)
      const pr = p ? p.getBoundingClientRect() : null
      const cr = c ? c.getBoundingClientRect() : null
      if (!pr || !cr) return { found: false, hasPreview: !!p, hasCard: !!c }
      return {
        found: true,
        preview: { left: Math.round(pr.left), top: Math.round(pr.top), bottom: Math.round(pr.bottom), width: Math.round(pr.width) },
        card: { left: Math.round(cr.left), top: Math.round(cr.top), width: Math.round(cr.width) },
        leftDiff: Math.round(pr.left) - Math.round(cr.left),
        widthDiff: Math.round(pr.width) - Math.round(cr.width),
        gapAboveCard: Math.round(cr.top) - Math.round(pr.bottom),
      }
    },
    [prevSel, cardSel],
  )
}

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex')

/**
 * 像素金标准：截图（可限定元素）与 golden/name.png 比较。
 * 首次=创建(created)，之后=精确 sha 比较(match/diff)。返回 {status, file, hash}。
 */
export async function golden(page, name, opts = {}) {
  const dir = opts.goldenDir
  await mkdir(dir, { recursive: true })
  const file = join(dir, name + '.png')
  const buf = opts.sel ? await page.locator(opts.sel).first().screenshot() : await page.screenshot()
  const hash = sha256(buf)
  const prev = await readFile(file).catch(() => null)
  if (prev === null) {
    await writeFile(file, buf)
    return { status: 'created', file, hash }
  }
  const prevHash = sha256(prev)
  return { status: prevHash === hash ? 'match' : 'diff', file, hash, prevHash }
}

/** 取 aria 快照（Playwright Locator.ariaSnapshot）。 */
export async function ariaSnapshot(page, sel = 'body') {
  const loc = sel === 'body' ? page.locator('body') : page.locator(sel).first()
  if (typeof loc.ariaSnapshot !== 'function') throw new Error('ariaSnapshot 不可用（需较新 Playwright）')
  return loc.ariaSnapshot()
}

/** aria 金标准：与 aria/name.aria.txt 比较（首次创建，之后 match/diff）。 */
export async function goldenAria(page, name, opts = {}) {
  const dir = opts.dir
  await mkdir(dir, { recursive: true })
  const file = join(dir, name + '.aria.txt')
  const snap = await ariaSnapshot(page, opts.sel || 'body')
  const prev = await readFile(file, 'utf8').catch(() => null)
  if (prev === null) {
    await writeFile(file, snap)
    return { status: 'created', file }
  }
  return { status: prev.trim() === snap.trim() ? 'match' : 'diff', file }
}

/** 截图到指定文件（spec 可直接用；CLI 的 h.shot 绑定到感知目录，签名 h.shot(name)）。 */
export async function shot(page, filePath) {
  await page.screenshot({ path: filePath })
  return filePath
}

/** 点任意选择器（不只 data-*）。 */
export async function click(page, selector, opts = {}) {
  await page.locator(selector).first().click(opts)
  await page.waitForTimeout(opts.settleMs ?? 300)
}

/** 等元素可见。 */
export async function waitFor(page, selector, timeout = 15000) {
  await page.locator(selector).first().waitFor({ state: 'visible', timeout })
}

/** 插件已装载的 DOM 证据：返回带该 data-* 属性的元素是否存在。 */
export async function smoke(page, attr) {
  return (await page.locator(`[${attr}]`).count()) > 0
}
