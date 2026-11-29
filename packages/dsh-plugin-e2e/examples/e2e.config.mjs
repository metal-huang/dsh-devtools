// 示例配置：plugin 指向你的插件构建产物目录（含 client.js），spec 指向你的 spec。
export default {
  plugin: '.',
  spec: 'e2e/e2e.spec.mjs',
  out: '.tmp/e2e',
  channel: 'chromium',
}
