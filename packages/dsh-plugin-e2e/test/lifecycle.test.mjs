import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createAbortState,
  createCleanupBook,
  createLaneFinalizer,
  createOnceFinalizer,
  installSignalHandlers,
  withCleanupSummary,
} from '../src/lifecycle.mjs'
import { cleanupStdioResources, runStdioLane } from '../src/stdio.mjs'

class FakeSignalTarget {
  handlers = new Map()

  on(signal, handler) {
    this.handlers.set(signal, handler)
  }

  removeListener(signal, handler) {
    if (this.handlers.get(signal) === handler) this.handlers.delete(signal)
  }

  emit(signal) {
    return this.handlers.get(signal)?.(signal)
  }
}

test('清理步骤幂等，close 抛错会入账且不阻断后续资源', async () => {
  const book = createCleanupBook()
  let stopCalls = 0
  let finishStop
  const first = book.run('instance.stop', () => {
    stopCalls++
    return new Promise((resolve) => {
      finishStop = resolve
    })
  })
  const second = book.run('instance.stop', () => {
    stopCalls++
  })
  assert.strictEqual(first, second)
  await Promise.resolve()
  finishStop({ removed: true })
  await Promise.all([first, second])

  let mockClosed = 0
  await book.run('browser.close', () => {
    throw new Error('browser close failed')
  })
  await book.run('mock.close', () => {
    mockClosed++
  })
  const summary = withCleanupSummary({ failed: false }, book)
  assert.equal(stopCalls, 1)
  assert.equal(mockClosed, 1)
  assert.equal(summary.failed, true)
  assert.match(summary.cleanupErrors.join('\n'), /browser\.close: .*browser close failed/)
  assert.equal(book.cleanup.filter((entry) => entry.step === 'instance.stop').length, 1)
})

test('spec 成功但 instance.stop 返回 rm 失败时 exit 语义变为失败', async () => {
  const book = createCleanupBook()
  await book.run('instance.stop', () => ({ removed: false, error: 'home is locked' }))
  const summary = withCleanupSummary({ failed: false }, book)
  assert.equal(summary.failed, true)
  assert.match(summary.cleanupErrors[0], /instance\.stop: home is locked/)
  assert.deepEqual(summary.cleanup[0].result, { removed: false, error: 'home is locked' })
})

test('sweep 的 rm-failed/error 与抛异常都进入 cleanupErrors', async () => {
  const book = createCleanupBook()
  await book.run('sweep', () => ({
    removed: [],
    skipped: ['locked', 'stat-error'],
    skippedReasons: { locked: 'rm-failed', 'stat-error': 'error' },
  }))
  await book.run('second-sweep', () => {
    throw new Error('registry unreadable')
  })
  const summary = withCleanupSummary({ failed: false }, book)
  assert.equal(summary.failed, true)
  assert.match(summary.cleanupErrors.join('\n'), /sweep: locked: rm-failed/)
  assert.match(summary.cleanupErrors.join('\n'), /sweep: stat-error: error/)
  assert.match(summary.cleanupErrors.join('\n'), /second-sweep: .*registry unreadable/)
})

test('user-home/in-use/too-new、三种保护性 marker/repository skip、dryRun、missing 不算失败', async () => {
  const book = createCleanupBook()
  await book.run('instance.stop', () => [
    { removed: false, skipped: true, reason: 'user-home' },
    { removed: false, skipped: true, reason: 'missing' },
    { removed: false, dryRun: true },
  ])
  await book.run('sweep', () => ({
    removed: [],
    skipped: ['a', 'b', 'c', 'd', 'e', 'f'],
    skippedReasons: {
      a: 'user-home',
      b: 'in-use',
      c: 'too-new',
      d: 'missing-owner-marker',
      e: 'invalid-owner-marker',
      f: 'git-repository',
    },
    dryRun: true,
  }))
  const summary = withCleanupSummary({ failed: false }, book)
  assert.equal(summary.failed, false)
  assert.deepEqual(summary.cleanupErrors, [])
})

test('清理失败保留原 spec error，禁用 sweep 可无清理错误', async () => {
  const book = createCleanupBook()
  const specError = 'Error: original spec assertion'
  await book.run('sweep', () => null)
  await book.run('app.close', () => {
    throw new Error('app close failed')
  })
  const summary = withCleanupSummary({ failed: true, error: specError }, book)
  assert.equal(summary.error, specError)
  assert.equal(summary.failed, true)
  assert.match(summary.cleanupErrors[0], /app close failed/)

  const disabled = createCleanupBook()
  await disabled.run('sweep', () => null)
  const disabledSummary = withCleanupSummary({ failed: false }, disabled)
  assert.equal(disabledSummary.failed, false)
  assert.deepEqual(disabledSummary.cleanup, [])
  assert.deepEqual(disabledSummary.cleanupErrors, [])
})

test('SIGINT/SIGTERM 共用一次 finalizer，清理完成后才 exit 130', async () => {
  const target = new FakeSignalTarget()
  const book = createCleanupBook()
  const order = []
  const exits = []
  let closeCalls = 0
  const finalize = createOnceFinalizer(async (exitCode, { signal }) => {
    order.push(`finalize:${signal}`)
    await book.run('app.close', async () => {
      closeCalls++
      await Promise.resolve()
      order.push('closed')
    })
    return { summary: withCleanupSummary({ failed: false }, book), exitCode }
  })
  const signals = installSignalHandlers({
    target,
    finalize,
    exit: (code) => {
      exits.push(code)
      order.push(`exit:${code}`)
    },
  })
  const first = target.emit('SIGINT')
  const repeated = target.emit('SIGTERM')
  assert.strictEqual(first, repeated)
  const [result] = await Promise.all([first, repeated])
  await signals.handleSignal('SIGINT')

  assert.equal(result.exitCode, 130)
  assert.equal(result.summary.failed, false)
  assert.equal(closeCalls, 1)
  assert.deepEqual(exits, [130])
  assert.deepEqual(order, ['finalize:SIGINT', 'closed', 'exit:130'])
  signals.dispose()
  assert.equal(target.handlers.size, 0)
})

test('SIGTERM 在清理失败后仍 exit 143，summary 同时保留清理失败', async () => {
  const target = new FakeSignalTarget()
  const book = createCleanupBook()
  const exits = []
  const finalize = createOnceFinalizer(async (exitCode) => {
    await book.run('mock.close', () => {
      throw new Error('mock close failed')
    })
    return { summary: withCleanupSummary({ failed: false }, book), exitCode }
  })
  installSignalHandlers({ target, finalize, exit: (code) => exits.push(code) })
  const result = await target.emit('SIGTERM')
  assert.equal(result.exitCode, 143)
  assert.equal(result.summary.failed, true)
  assert.deepEqual(exits, [143])
})

test('browser 信号收尾 summary.failed=true 且只打印 FAIL、不打印 PASS', async () => {
  const cleanup = createCleanupBook()
  const reports = []
  const output = []
  const originalError = 'Error: preserved browser error'
  const specFailed = false
  const finalize = createLaneFinalizer({
    cleanup,
    p: { writeReport: async (summary) => reports.push(summary) },
    onDone: () => null,
    label: 'dsh-e2e',
    clean: async () => {},
    getSummary: (signal) => ({
      lane: 'browser',
      failed: specFailed || Boolean(signal),
      error: originalError,
      outDir: 'fake-out',
    }),
  })
  const log = console.log
  const error = console.error
  let result
  console.log = (...args) => output.push(args.join(' '))
  console.error = (...args) => output.push(args.join(' '))
  try {
    result = await finalize(130, { signal: 'SIGINT' })
  } finally {
    console.log = log
    console.error = error
  }
  assert.equal(result.exitCode, 130)
  assert.equal(result.summary.failed, true)
  assert.equal(result.summary.error, originalError)
  assert.equal(reports[0].failed, true)
  assert.ok(output.some((line) => line.includes('=== dsh-e2e FAIL')))
  assert.equal(
    output.some((line) => line.includes('PASS')),
    false,
  )
})

test('启动阶段抛错后同一 finalizer 仍关闭已分配资源并保留启动错误', async () => {
  const book = createCleanupBook()
  let closed = 0
  let startupError
  const finalize = createOnceFinalizer(async () => {
    await book.run('app.close', () => {
      closed++
    })
    const summary = withCleanupSummary({ failed: true, error: startupError }, book)
    return { summary, exitCode: summary.failed ? 1 : 0 }
  })
  try {
    throw new Error('electron launch failed')
  } catch (error) {
    startupError = String(error)
  }
  const result = await finalize(1)
  assert.equal(closed, 1)
  assert.equal(result.exitCode, 1)
  assert.equal(result.summary.error, 'Error: electron launch failed')
})

test('创建中的 mock 被信号收尾等待且只 close 一次', async () => {
  const book = createCleanupBook()
  let resolveMock
  let closeCalls = 0
  const pending = new Promise((resolve) => {
    resolveMock = resolve
  })
  book.register('mock.close', async () => {
    const mock = await pending
    closeCalls++
    await mock.close()
  })
  const first = book.run('mock.close')
  const repeated = book.run('mock.close')
  assert.strictEqual(first, repeated)
  resolveMock({
    async close() {
      await Promise.resolve()
    },
  })
  await Promise.all([first, repeated])
  await book.run('mock.close')
  assert.equal(closeCalls, 1)
})

test(
  'stdio 等长 pending 槽时 abort 立即收尾，迟到槽位仍只释放一次',
  { timeout: 5000 },
  async () => {
    const cleanup = createCleanupBook()
    const abortState = createAbortState()
    let resolveSlot
    let releaseCalls = 0
    let homeCalls = 0
    const running = runStdioLane({
      config: {},
      plugin: 'unused',
      specPath: 'unused.mjs',
      outDir: 'unused',
      emit() {},
      expect() {},
      expectClose() {},
      cleanup,
      abortState,
      deps: {
        acquireSlot: () =>
          new Promise((resolve) => {
            resolveSlot = resolve
          }),
        createTempHome: () => {
          homeCalls++
          throw new Error('abort 后不得创建 home')
        },
      },
    })
    const rejected = assert.rejects(running, (error) => error.code === 'DSH_E2E_ABORTED')
    const startedAt = Date.now()
    abortState.abort('SIGTERM')
    let timeout
    try {
      await Promise.race([
        cleanupStdioResources(cleanup),
        new Promise((_, reject) => {
          timeout = setTimeout(() => reject(new Error('abort 后仍等待未完成槽位')), 2000)
        }),
      ])
    } finally {
      clearTimeout(timeout)
    }
    await rejected
    assert.ok(Date.now() - startedAt < 2000, 'abort 后 finalizer 必须在 2 秒内完成')
    assert.equal(homeCalls, 0)
    assert.equal(releaseCalls, 0, '尚未 acquire 成功时不能假装释放')

    resolveSlot(async () => {
      releaseCalls++
    })
    await new Promise((resolve) => setImmediate(resolve))
    await cleanupStdioResources(cleanup)
    assert.equal(homeCalls, 0)
    assert.equal(releaseCalls, 1, '迟到 acquire 成功后必须恰好释放一次')
  },
)

test('stdio cleanupOwnHome 的 rm 失败进入 summary 并令 failed=true', async () => {
  const cleanup = createCleanupBook()
  cleanup.register('home.cleanup', () => ({ removed: false, error: 'stdio rm failed' }))
  await cleanupStdioResources(cleanup)
  const summary = withCleanupSummary({ failed: false }, cleanup)
  assert.equal(summary.failed, true)
  assert.match(summary.cleanupErrors.join('\n'), /home\.cleanup: stdio rm failed/)
})
