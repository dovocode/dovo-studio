import { beforeEach, expect, it, vi } from 'vite-plus/test'

const store = new Map<string, string>()
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => store.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      store.set(key, value)
    },
    removeItem: async (key: string) => {
      store.delete(key)
    },
  },
}))
beforeEach(() => store.clear())

it('records fatal errors and unhandled rejections once and hands them to the previous handler', async () => {
  const { installCrashRecorder, readLastCrash, clearLastCrash } = await import('./crash-log')
  const previous = vi.fn<(error: unknown, fatal?: boolean) => void>()
  let handler: ((error: unknown, fatal?: boolean) => void) | undefined
  let tracker: { onUnhandled: (id: number, error: unknown) => void } | undefined
  Object.assign(globalThis, {
    ErrorUtils: {
      getGlobalHandler: () => previous,
      setGlobalHandler: (next: typeof handler) => {
        handler = next
      },
    },
    HermesInternal: {
      enablePromiseRejectionTracker: (options: typeof tracker) => {
        tracker = options
      },
    },
  })
  installCrashRecorder()
  installCrashRecorder()
  handler?.(new Error('Boom X-API-Key: mobile-secret'), true)
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(store.get('dovo.lastCrash')).not.toContain('mobile-secret')
  expect(previous).toHaveBeenCalledWith(expect.any(Error), true)
  expect(await readLastCrash()).toMatchObject({
    message: 'Error: Boom X-API-Key: [redacted]',
    fatal: true,
  })
  tracker?.onUnhandled(1, 'lost promise')
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(await readLastCrash()).toMatchObject({ message: 'lost promise', fatal: false })
  await clearLastCrash()
  expect(await readLastCrash()).toBeNull()
})

it('sanitizes legacy records and rejects malformed crash flags', async () => {
  const { readLastCrash } = await import('./crash-log')
  store.set(
    'dovo.lastCrash',
    JSON.stringify({ at: 'now', message: 'Authorization: Basic dXNlcjpwYXNz', fatal: false }),
  )
  expect(JSON.stringify(await readLastCrash())).not.toContain('dXNlcjpwYXNz')
  store.set('dovo.lastCrash', JSON.stringify({ at: 'now', message: 'error', fatal: 'yes' }))
  expect(await readLastCrash()).toBeNull()
})

it('retains a 10-entry redacted ring buffer with scrubbed stack frames', async () => {
  const { recordCrash, readCrashHistory, clearLastCrash } = await import('./crash-log')
  for (let i = 1; i <= 12; i++) {
    const err = new Error(`Crash #${i}`)
    err.stack = `Error: Crash #${i}\n  at foo (Authorization: Bearer super-secret-token-${i})\n  at bar (app.tsx:${i})`
    await recordCrash(err, i === 12)
  }
  const history = await readCrashHistory()
  expect(history).toHaveLength(10)
  expect(history[0]?.message).toBe('Error: Crash #12')
  expect(history[0]?.fatal).toBe(true)
  expect(history[0]?.stack).toContain('at bar (app.tsx:12)')
  expect(history[0]?.stack).not.toContain('super-secret-token-12')
  expect(history[9]?.message).toBe('Error: Crash #3')
  await clearLastCrash()
  expect(await readCrashHistory()).toEqual([])
})
