import { Effect } from 'effect'
import { describe, expect, it } from 'vite-plus/test'
import { startPolling } from './polling.js'

describe('startPolling', () => {
  it('coalesces a refresh during an active cycle into one follow-up run instead of double-firing', async () => {
    let runs = 0
    let releaseFirst: (() => void) | undefined
    const firstStarted = new Promise<void>((resolve) => {
      releaseFirst = resolve
    })
    let continueFirst: (() => void) | undefined
    const gate = new Promise<void>((resolve) => {
      continueFirst = resolve
    })

    const poller = startPolling(
      Effect.promise(async () => {
        runs += 1
        if (runs === 1) {
          releaseFirst?.()
          await gate
        }
      }),
      {
        interval: 10_000,
        onError: () => {},
      },
    )

    try {
      await firstStarted
      poller.refresh()
      continueFirst?.()
      await new Promise((resolve) => setTimeout(resolve, 60))
      expect(runs).toBe(2)
    } finally {
      await poller.stop()
    }
  })
})
