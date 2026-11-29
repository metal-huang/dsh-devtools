import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import * as runtime from '../src/instance.mjs'

const declarations = await readFile(new URL('../types/instance.d.ts', import.meta.url), 'utf8')

test('instance.d.ts 声明导出与 dsh-isolated-env 运行时转发完全对齐', () => {
  const declaredExports = [...declarations.matchAll(/^export declare (?:const|function) (\w+)/gm)]
    .map((match) => match[1])
    .sort()
  const runtimeExports = Object.keys(runtime).sort()
  assert.deepEqual(declaredExports, runtimeExports)
})

test('instance.d.ts 暴露并发槽 release、临时 home 参数与 sweep 返回字段', () => {
  assert.match(declarations, /export declare function acquireSlot\(o\?:/)
  assert.match(declarations, /\}\): Promise<SlotRelease>/)
  assert.match(declarations, /export type SlotRelease = \{[\s\S]*?\(\): Promise<void>/)
  assert.match(declarations, /slotDir: string/)
  assert.match(declarations, /setHome\(home: string\): Promise<void>/)
  assert.match(declarations, /timeoutMs\?: number/)
  assert.match(declarations, /pollMs\?: number/)
  assert.match(declarations, /slotTimeoutMs\?: number/)
  assert.match(declarations, /wouldRemove: string\[\]/)
  assert.match(declarations, /dryRun: boolean/)
  assert.match(
    declarations,
    /safeRemoveHome\([\s\S]*?o\?: \{ reason\?: string; dryRun\?: boolean \}/,
  )
})
