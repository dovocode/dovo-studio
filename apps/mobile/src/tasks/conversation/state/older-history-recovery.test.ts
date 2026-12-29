import { expect, it, vi } from 'vite-plus/test'
import { OlderHistoryTimeoutError, runWithHistoryDeadline } from './older-history-recovery'

it('stops waiting even when the old transport ignores its abort signal', async () => {
  vi.useFakeTimers()
  try {
    let received: AbortSignal | undefined
    const hung = runWithHistoryDeadline((signal) => {
      received = signal
      return new Promise(() => {})
    }, 500)
    await Promise.all([
      expect(hung).rejects.toBeInstanceOf(OlderHistoryTimeoutError),
      vi.advanceTimersByTimeAsync(500),
    ])
    expect(received?.aborted).toBe(true)
  } finally {
    vi.useRealTimers()
  }
})
it('cancels the old page immediately on navigation, without calling it a timeout', async () => {
  const parent = new AbortController()
  const navigated = new Error('Left thread')
  const pending = runWithHistoryDeadline(() => new Promise(() => {}), 15000, parent.signal)
  parent.abort(navigated)
  await expect(pending).rejects.toBe(navigated)
  const work = vi.fn<() => Promise<void>>()
  await expect(runWithHistoryDeadline(work, 15000, parent.signal)).rejects.toBe(navigated)
  expect(work).not.toHaveBeenCalled()
})
