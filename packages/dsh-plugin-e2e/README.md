# dsh-plugin-e2e

插件无关的 DSH E2E 复用器：同一套引擎编排「隔离 dsh web 实例 + mock 模型 + Playwright 浏览器 + 感知」，各插件只写 `e2e.config.mjs` + 一个 spec。

## 用
```bash
# 在任意插件仓库根，写好 e2e.config.mjs + e2e/*.spec.mjs 后：
dsh-plugin-e2e init            # 生成 e2e.config.mjs + e2e/*.spec.mjs 骨架
dsh-plugin-e2e run             # 默认读 ./e2e.config.mjs
dsh-plugin-e2e run --keep-on-failure  # 失败保留实例，打印 URL 供接手
dsh-plugin-e2e print-skill     # 打印随包发布的接入说明书
dsh-plugin-e2e install-skill   # 把 skill 装进 ./.dsh/skills/dsh-plugin-e2e
```

`e2e.config.mjs`（每项目仅此 + spec）：
```js
export default {
  plugin: '.',                 // 目标插件目录（含 package.json 的 dsh.bundle）
  spec: 'e2e/preview-dock.spec.mjs',
  out: '.tmp/e2e',             // 截图/trace/events 落这里（gitignore）
  channel: 'msedge',           // Playwright 浏览器频道（系统 Edge，无需下载）
}
```

spec：
```js
import { defineSpec } from 'dsh-plugin-e2e'
export default defineSpec(async ({ page, h, expect, expectClose }) => {
  await h.enableSetting(page, 'myplugin.someFlag', '1')
  await h.mockPost(page, '**/myplugin/api', { ok: true, text: '...' })
  await h.typeDraft(page, '草稿')
  await h.clickAttr(page, 'data-myplugin-btn')
  const g = await h.rects(page, '.my-preview', '[data-composer-card]')
  expectClose(g.widthDiff, 0, 2, '预览宽度应等于输入框卡片')
  await h.shot(page, 'result')
})
```

## 引擎做什么（插件无关）
- `instance.mjs`：临时 `DSH_HOME` + 从 shipped `web` 模板建 profile + 按插件 `package.json` junction 接线 + 注入 mock provider + `dsh web --no-open --port` + 抓 token URL。
- `browser.mjs`：Playwright（系统 Edge）+ 通用动作（关引导弹窗 / 写 localStorage 开关 / 拦请求 mock / 键入 / 点 data-* 按钮 / 取几何）。
- `perception.mjs`：结构化事件流（events.json）+ 每步截图 + Playwright trace（trace.zip）+ summary。
- `cli.mjs`：`dsh-plugin-e2e run`。

## 边界
不 vendor harness、不依赖 DSH 源码树、仅 devDependency；每次 run 独立 `DSH_HOME` + 随机端口，多项目/并行互不污染。模型用 mock provider 只是为了让输入框可用；真正的业务请求由 spec 的 `mockPost` 拦。
