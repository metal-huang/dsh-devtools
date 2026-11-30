// browser/http/desktop 共用的收尾账本与信号生命周期。
// 清理失败不覆盖 spec 错误；所有步骤记录后由调用方一次性写 summary。
export const say = (...args) =>
  process.env.DSH_E2E_JSON ? console.error(...args) : console.log(...args)

function reportSweep(result) {
  if (!result) return
  if (result.wouldRemove?.length) {
    say(`[sweep][dry-run] 计划清理: ${result.wouldRemove.length} 个（未删除，实际释放 0.0MB）`)
  }
  if (result.removed.length) {
    const mb = (result.freedBytes / 1024 / 1024).toFixed(1)
    say(`[sweep] 清理残留临时 home: ${result.removed.length} 个，释放 ${mb}MB`)
  }
  if (result.skipped.length) {
    const by = Object.values(result.skippedReasons || {}).reduce(
      (counts, reason) => ((counts[reason] = (counts[reason] || 0) + 1), counts),
      {},
    )
    const detail = Object.entries(by)
      .map(([reason, count]) => `${reason}=${count}`)
      .join(' ')
    say(`[sweep] 跳过: ${result.skipped.length} 个${detail ? '（' + detail + '）' : ''}`)
  }
}

const EXPECTED_SKIP_REASONS = new Set([
  'user-home',
  'in-use',
  'too-new',
  'missing-owner-marker',
  'invalid-owner-marker',
  'git-repository',
  'dryRun',
  'dry-run',
  'missing',
])

export function cleanupErrorText(error) {
  return String((error && error.stack) || error)
}

function expectedResult(result) {
  return Boolean(
    result.dryRun ||
    (result.skipped && EXPECTED_SKIP_REASONS.has(result.reason)) ||
    EXPECTED_SKIP_REASONS.has(result.reason),
  )
}

function addSkippedReasonFailures(value, addError) {
  if (!value.skippedReasons || typeof value.skippedReasons !== 'object') return
  for (const [name, reason] of Object.entries(value.skippedReasons)) {
    if (!EXPECTED_SKIP_REASONS.has(reason)) addError(`${name}: ${reason}`)
  }
}

function addObjectFailures(value, addError) {
  if (Array.isArray(value.cleanupErrors)) {
    for (const error of value.cleanupErrors) addError(cleanupErrorText(error))
  }
  addSkippedReasonFailures(value, addError)
  const expected = expectedResult(value)
  if (value.error && !expected) addError(cleanupErrorText(value.error))
  if (['rm-failed', 'error'].includes(value.reason) && !expected) {
    addError(value.error ? cleanupErrorText(value.error) : value.reason)
  }
  if (value.failed === true && !value.error && !value.cleanupErrors?.length) {
    addError('清理返回 failed=true')
  }
}

function visitCleanupResult(value, seen, addError) {
  if (value === null || value === undefined) return
  if (Array.isArray(value)) {
    for (const item of value) visitCleanupResult(item, seen, addError)
    return
  }
  if (typeof value !== 'object' || seen.has(value)) return
  seen.add(value)
  addObjectFailures(value, addError)
  // instance.stop 可返回单个清理结果，也可返回 { cleanup } / { cleanup: [...] }。
  if ('cleanup' in value) visitCleanupResult(value.cleanup, seen, addError)
}

/** 把 stop/safeRemoveHome/sweep 的返回值中的真实失败收进账本；预期跳过不算失败。 */
export function recordCleanupResult(book, step, result) {
  const before = book.cleanupErrors.length
  const addError = (message) => {
    const text = `${step}: ${String(message)}`
    if (!book.cleanupErrors.includes(text)) book.cleanupErrors.push(text)
  }
  visitCleanupResult(result, new Set(), addError)

  if (result !== null && result !== undefined) {
    book.cleanup.push({
      step,
      ok: book.cleanupErrors.length === before,
      result,
    })
  }
  return result
}

/** 创建幂等清理账本。同一步并发/重复调用共享同一 Promise，失败被记录且不阻断后续步骤。 */
export function createCleanupBook() {
  const book = { cleanup: [], cleanupErrors: [], steps: new Map() }
  const execute = (entry) => {
    if (!entry.running) {
      entry.running = Promise.resolve()
        .then(entry.operation)
        .then(
          (result) => recordCleanupResult(book, entry.step, result),
          (error) => {
            const text = cleanupErrorText(error)
            if (!book.cleanupErrors.includes(`${entry.step}: ${text}`)) {
              book.cleanupErrors.push(`${entry.step}: ${text}`)
            }
            book.cleanup.push({ step: entry.step, ok: false })
            return undefined
          },
        )
    }
    return entry.running
  }
  // 资源仍在创建时先登记清理闭包；信号收尾可等待创建结果，普通路径不会提前执行。
  book.register = (step, operation) => {
    if (book.steps.has(step)) return
    book.steps.set(step, { step, operation, running: null })
  }
  book.run = (step, operation = () => undefined) => {
    let entry = book.steps.get(step)
    if (!entry) {
      entry = { step, operation, running: null }
      book.steps.set(step, entry)
    }
    return execute(entry)
  }
  return book
}

/** 普通 finally 与信号 handler 共用的单次 finalizer；第一个调用决定退出语义。 */
export function createOnceFinalizer(finalize) {
  let running
  return (exitCode, options = {}) => {
    if (!running) running = Promise.resolve().then(() => finalize(exitCode, options))
    return running
  }
}

function abortError(signal) {
  const error = new Error(`收到 ${signal}，停止后续启动步骤`)
  error.code = 'DSH_E2E_ABORTED'
  return error
}

export function createAbortState() {
  const listeners = new Set()
  return {
    signal: null,
    abort(signal) {
      if (this.signal) return
      this.signal = signal
      for (const listener of [...listeners]) listener()
    },
    onAbort(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

export function throwIfAborted(state) {
  if (state?.signal) throw abortError(state.signal)
}

/** 让不可取消的启动等待可立即响应信号；底层 Promise 仍由调用方挂后续清理。 */
export function raceWithAbort(promise, state) {
  throwIfAborted(state)
  let unsubscribe
  const interrupted = new Promise((_, reject) => {
    unsubscribe = state.onAbort(() => reject(abortError(state.signal)))
  })
  return Promise.race([promise, interrupted]).finally(() => unsubscribe())
}

/**
 * 安装幂等 SIGINT/SIGTERM 收尾。重复信号不会重复清理或退出；
 * 等 finalizer 完成后才以 130/143 退出（finalizer 可返回最终 exitCode）。
 */
export function installSignalHandlers({
  target = process,
  finalize,
  exit = (code) => process.exit(code),
}) {
  let running
  const handleSignal = (signal) => {
    if (!running) {
      const requestedCode = signal === 'SIGINT' ? 130 : 143
      running = (async () => {
        let result
        try {
          result = await finalize(requestedCode, { signal })
          return result
        } finally {
          exit(result?.exitCode ?? requestedCode)
        }
      })()
    }
    return running
  }
  target.on('SIGINT', handleSignal)
  target.on('SIGTERM', handleSignal)
  return {
    handleSignal,
    dispose() {
      target.removeListener('SIGINT', handleSignal)
      target.removeListener('SIGTERM', handleSignal)
    },
  }
}

/** 清理错误独立列出，不覆盖原 spec error；任一真实清理失败都令 summary.failed=true。 */
export function withCleanupSummary(summary, book) {
  const cleanupErrors = [...book.cleanupErrors]
  return {
    ...summary,
    failed: Boolean(summary.failed || cleanupErrors.length),
    cleanup: book.cleanup.map(({ step, ok, result }) => ({
      step,
      ok,
      ...(result === undefined ? {} : { result }),
    })),
    cleanupErrors,
  }
}

/** 四车道共用：资源清理后 sweep，再写同一份文件/JSON 摘要并计算普通或信号退出码。 */
export function createLaneFinalizer({ cleanup, onDone, p, label, clean, getSummary }) {
  return createOnceFinalizer(async (exitCode, { signal } = {}) => {
    await clean(signal)
    const sweepResult = await cleanup.run('sweep', onDone)
    reportSweep(sweepResult)
    const summary = withCleanupSummary(getSummary(signal), cleanup)
    await p.writeReport(summary)
    if (process.argv.includes('--json')) process.stdout.write(JSON.stringify(summary) + '\n')
    say(`\n=== ${label} ${summary.failed ? 'FAIL' : 'PASS'} ===`)
    say('artifacts: ' + summary.outDir)
    return { summary, exitCode: signal ? exitCode : summary.failed ? 1 : 0 }
  })
}
