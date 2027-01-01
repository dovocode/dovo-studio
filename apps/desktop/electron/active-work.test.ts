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

it.each(['finished', 'running', 'failed'])(
  'ignores a %s poll that settles after Keep open',
  async (result) => {
    vi.useFakeTimers()
    try {
      const poll = Promise.withResolvers<string[]>()
      const inspect = vi.fn(async () => ['Build'])
      const ask = vi.fn(async () => 0).mockResolvedValueOnce(1)
      const quit = vi.fn<() => void>()
      const allow = quitGuard(inspect, ask, quit)
      expect(await allow()).toBe(false)
      inspect.mockReturnValueOnce(poll.promise)
      await vi.advanceTimersByTimeAsync(5000)
      expect(inspect).toHaveBeenCalledTimes(2)
      expect(await allow()).toBe(false)
      if (result === 'failed') poll.reject(new Error('Offline'))
      else poll.resolve(result === 'finished' ? [] : ['Build'])
      await vi.advanceTimersByTimeAsync(5000)
      expect(quit).not.toHaveBeenCalled()
      expect(inspect).toHaveBeenCalledTimes(3)
    } finally {
      vi.useRealTimers()
    }
  },
)

it('ignores a superseded inspection and a late Stop and quit answer', async () => {
  const first = Promise.withResolvers<string[]>()
  const answer = Promise.withResolvers<number>()
  const opened = Promise.withResolvers<void>()
  const inspect = vi.fn(async () => ['Build']).mockReturnValueOnce(first.promise)
  const ask = vi
    .fn(async () => 0)
    .mockImplementationOnce(() => {
      opened.resolve()
      return answer.promise
    })
  const allow = quitGuard(inspect, ask, vi.fn())
  const checking = allow()
  const asking = allow()
  await opened.promise
  expect(await allow()).toBe(false)
  first.resolve([])
  answer.resolve(2)
  expect(await checking).toBe(false)
  expect(await asking).toBe(false)
  expect(ask).toHaveBeenCalledTimes(2)
})
