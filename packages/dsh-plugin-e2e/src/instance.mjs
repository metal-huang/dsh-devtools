// 兼容别名：历史上 `dsh-plugin-e2e/instance` 指向本包的 instance.mjs；
// 抽包后改为转发 `dsh-isolated-env`，保留该 subpath 导出以免消费者导入回归。
export * from 'dsh-isolated-env'
