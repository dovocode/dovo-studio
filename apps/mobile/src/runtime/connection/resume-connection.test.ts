import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'
import { retryRuntimeSync, startRuntimeSync } from '@dovo/protocol'
import { resumeConnection } from './resume-connection'

const connection = { address: 'http://resume.local', token: 'resume-device-token-long-enough' }
let live: ReturnType<typeof startRuntimeSync>
let tickets: AbortSignal[]

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal(
    'WebSocket',
    class {
      close() {}
    },
  )
  tickets = []
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>((_input, options) => {
      if (options?.signal) tickets.push(options.signal)
      return new Promise(() => {})
    }),
  )
})
afterEach(() => {
  live.stop()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

/** Foregrounding starts a new sync, then reads the network after `readDelay` milliseconds. */
async function resume(input: { handover: boolean; readDelay: number }) {
  live = startRuntimeSync(connection, { onSnapshot: () => {} })
  const wake = vi.fn<() => void>(() => live.refresh())
  resumeConnection({
    readNetwork: () =>
      new Promise<boolean>((resolve) => {
        setTimeout(() => resolve(input.handover), input.readDelay)
      }),
    applyNetwork: (handover) => {
      if (handover) retryRuntimeSync(connection)
      return handover
    },
    wake,
  })
  await vi.advanceTimersByTimeAsync(0)
  expect(tickets).toHaveLength(1)
  await vi.advanceTimersByTimeAsync(1000)
  return wake
}

it.each([20, 400])(
  'keeps the ticket that foregrounding just started when the same network is read after %i ms',
  async (readDelay) => {
    const wake = await resume({ handover: false, readDelay })
    expect(wake).toHaveBeenCalledOnce()
    expect(tickets).toHaveLength(1)
    expect(tickets[0]?.aborted).toBe(false)
  },
)

it.each([20, 400])(
  'replaces a ticket from the previous network when a handover is read after %i ms',
  async (readDelay) => {
    await resume({ handover: true, readDelay })
    expect(tickets[0]?.aborted).toBe(true)
    expect(tickets).toHaveLength(2)
    expect(tickets[1]?.aborted).toBe(false)
  },
)

it('still wakes the computer once when the network read fails', () => {
  live = startRuntimeSync(connection, { onSnapshot: () => {} })
  const wake = vi.fn<() => void>()
  resumeConnection({
    readNetwork: () => Promise.reject(new Error('Native module unavailable')),
    applyNetwork: () => false,
    wake,
  })
  return vi.advanceTimersByTimeAsync(1000).then(() => expect(wake).toHaveBeenCalledOnce())
})
