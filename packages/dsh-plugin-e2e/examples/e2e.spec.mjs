// 示例 spec：CLI 注入 { page, h, expect, expectClose }。改成本插件自己的操作与断言。
export default async function ({ page, h, expect, expectClose }) {
  // 例：开某个开关、输入草稿、点按钮、量几何、截图
  // await h.enableSetting(page, 'myplugin.someFlag', '1')
  // await h.typeDraft(page, '草稿')
  // await h.clickAttr(page, 'data-myplugin-btn')
  // const g = await h.rects(page, '.my-preview', '[data-composer-card]')
  // expectClose(g.widthDiff, 0, 2, '预览宽度应等于输入框卡片')
  await h.shot('home')
  expect(true, '跑通了')
}
