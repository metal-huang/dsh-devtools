import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import {
  DEFAULT_SLOT,
  DEFAULT_TEMPLATE,
  SCAFFOLD_TEMPLATES,
  normalizeBundleId,
  renderTemplate,
  scaffoldFiles,
} from './templates.mjs'

export {
  DEFAULT_SLOT,
  DEFAULT_TEMPLATE,
  SCAFFOLD_TEMPLATES,
  normalizeBundleId,
  renderTemplate,
  scaffoldFiles,
}

/** 把骨架写进 targetDir；package.json 已存在时需 force。返回 {target, bundleId, template, written, skipped}。 */
export function initScaffold({
  dir = '.',
  name = '@local/my-plugin',
  id,
  slot = DEFAULT_SLOT,
  template = 'ui-panel',
  e2eConfigName = 'e2e.config.mjs',
  includeE2e = true,
  force = false,
} = {}) {
  const target = resolve(dir)
  if (existsSync(join(target, 'package.json')) && !force) {
    throw new Error(`目标已存在 package.json：${join(target, 'package.json')}（用 --force 覆盖）`)
  }
  const rendered = renderTemplate({ template, name, id, slot, e2eConfigName, includeE2e })
  const written = []
  const skipped = []
  for (const [rel, content] of Object.entries(rendered.files)) {
    const p = join(target, rel)
    if (existsSync(p) && !force) {
      skipped.push(rel)
      continue
    }
    mkdirSync(dirname(p), { recursive: true })
    writeFileSync(p, content)
    written.push(rel)
  }
  return {
    target,
    bundleId: rendered.bundleId,
    template: rendered.template,
    written,
    skipped,
  }
}
