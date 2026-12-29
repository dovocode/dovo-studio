import { it, expect, vi } from 'vite-plus/test'
import { quitGuard } from './active-work'
it('waits until local work finishes and lets a second Quit cancel waiting', async () => {
  vi.useFakeTimers()
  try {
    let names = ['Build']
    const ask = vi.fn<Parameters<typeof quitGuard>[1]>(async () => 1)
    const quit = vi.fn<() => void>()
    const allow = quitGuard(async () => names, ask, quit)
    expect(await allow()).toBe(false)
    expect(ask).toHaveBeenCalledWith(names)
    await vi.advanceTimersByTimeAsync(5000)
    expect(quit).not.toHaveBeenCalled()
    ask.mockResolvedValueOnce(0)
    expect(await allow()).toBe(false)
    names = []
    await vi.advanceTimersByTimeAsync(5000)
    expect(quit).not.toHaveBeenCalled()
    expect(await allow()).toBe(true)
    expect(ask).toHaveBeenCalledTimes(2)
    names = ['Other']
    expect(await allow()).toBe(false)
    names = []
    await vi.advanceTimersByTimeAsync(5000)
    expect(quit).toHaveBeenCalledOnce()
  } finally {
    vi.useRealTimers()
  }
})
