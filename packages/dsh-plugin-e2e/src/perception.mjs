// 感知层：结构化事件流 + 每步截图 + Playwright trace + 结果报告。
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export function createPerception(outDir) {
  const events = []
  let traceStarted = false
  const log = process.env.DSH_E2E_JSON ? (...a) => console.error(...a) : (...a) => console.log(...a)

  const emit = (phase, status, detail) => {
    const ev = { ts: new Date().toISOString(), phase, status, ...(detail ? { detail } : {}) }
    events.push(ev)
    const tag = status === 'fail' ? '✗' : status === 'ok' ? '✓' : '·'
    log(`${tag} [${phase}]${detail ? ' ' + JSON.stringify(detail) : ''}`)
    return ev
  }

  const shot = async (page, name) => {
    const file = join(outDir, `${name}.png`)
    try {
      await page.screenshot({ path: file })
      emit(`screenshot:${name}`, 'ok', { file })
      return file
    } catch (e) {
      emit(`screenshot:${name}`, 'fail', { error: String(e) })
      return undefined
    }
  }

  const startTrace = async (context) => {
    try {
      await context.tracing.start({ screenshots: true, snapshots: true })
      traceStarted = true
    } catch (e) {
      emit('trace:start', 'fail', { error: String(e) })
    }
  }

  const stopTrace = async (context) => {
    if (!traceStarted) return undefined
    const file = join(outDir, 'trace.zip')
    try {
      await context.tracing.stop({ path: file })
      emit('trace:stop', 'ok', { file })
      return file
    } catch (e) {
      emit('trace:stop', 'fail', { error: String(e) })
      return undefined
    }
  }

  const writeReport = async (summary) => {
    await mkdir(outDir, { recursive: true })
    await writeFile(join(outDir, 'events.json'), JSON.stringify(events, null, 2))
    await writeFile(join(outDir, 'summary.json'), JSON.stringify({ ...summary, events: events.length }, null, 2))
  }

  return { events, emit, shot, startTrace, stopTrace, writeReport }
}
