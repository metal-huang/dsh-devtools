// 示例 spec：CLI 注入 { page, h, expect, expectClose, mock }。
// 默认 browser lane 会真起自带 dsh-llm-mock（successText 默认“已按指令完成。”），这里演示一条真实闭环：
// 输入草稿 → Enter 发送 → 等 mock 回复渲染 → 断言 mock 至少收到一次请求。请改成本插件自己的操作与断言。
export default async function ({ page, h, expect, mock }) {
  expect(mock && typeof mock.url === 'string', 'browser lane 应注入真实可用的 mock')
  await h.typeDraft(page, 'e2e 示例：你好')
  await page.keyboard.press('Enter')
  // 通用文本等待：用 mock 的默认 successText，不依赖插件私有选择器。
  await page.getByText('已按指令完成。').first().waitFor({ state: 'visible', timeout: 30000 })
  expect(mock.requests.length >= 1, 'mock 应至少收到一次 /v1/chat/completions 请求')
  await h.shot('home')
  // 例：开某个开关、点按钮、量几何
  // await h.enableSetting(page, 'myplugin.someFlag', '1')
  // await h.clickAttr(page, 'data-myplugin-btn')
  // const g = await h.rects(page, '.my-preview', '[data-composer-card]')
  // expectClose(g.widthDiff, 0, 2, '预览宽度应等于输入框卡片')
}
