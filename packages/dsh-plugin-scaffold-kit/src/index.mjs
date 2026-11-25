import { mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { scaffoldFiles } from './templates.mjs'

export { scaffoldFiles }

/** 把骨架写进 targetDir；package.json 已存在时需 force。返回 {written, skipped}。 */
export function initScaffold({ dir = '.', name = '@local/my-plugin', id, slot = 'conversation.composer.dock', force = false } = {}) {
  const target = resolve(dir)
  if (existsSync(join(target, 'package.json')) && !force) {
    throw new Error(`目标已存在 package.json：${join(target, 'package.json')}（用 --force 覆盖）`)
  }
  const bundleId = id || name.split('/').pop().replace(/[^a-zA-Z0-9_-]/g, '-')
  const files = scaffoldFiles({ name, id: bundleId, slot })
  const written = []
  const skipped = []
  for (const [rel, content] of Object.entries(files)) {
    const p = join(target, rel)
    if (existsSync(p) && !force) {
      skipped.push(rel)
      continue
    }
    mkdirSync(dirname(p), { recursive: true })
    writeFileSync(p, content)
    written.push(rel)
  }
  return { target, bundleId, written, skipped }
}
