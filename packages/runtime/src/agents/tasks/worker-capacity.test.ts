import { expect, it, vi } from 'vite-plus/test'
import { WorkerCapacity } from './worker-capacity.js'

it('admits workers in order and reserves a slot before resolving', async () => {
  let active = 1
  const queue = new WorkerCapacity(() => active < 1)
  const granted: string[] = []
  const positions: number[] = []
  const first = queue.acquire(
    new AbortController().signal,
    () => {
      active++
      granted.push('first')
    },
    (p) => positions.push(p),
  )
  const second = queue.acquire(
    new AbortController().signal,
    () => {
      active++
      granted.push('second')
    },
    () => {},
  )
  expect(positions).toEqual([1, 1])
  active--
  queue.drain()
  await first
  expect(granted).toEqual(['first'])
  active--
  queue.drain()
  await second
  expect(granted).toEqual(['first', 'second'])
})

it('removes cancelled requests without consuming capacity', async () => {
  let available = false
  const queue = new WorkerCapacity(() => available)
  const controller = new AbortController()
  let granted = false
  const pending = queue.acquire(
    controller.signal,
    () => {
      granted = true
    },
    () => {},
  )
  const rejection = pending.catch((error: unknown) => error)
  controller.abort(new Error('Stopped'))
  expect(await rejection).toMatchObject({ message: 'Stopped' })
  available = true
  queue.drain()
  expect(granted).toBe(false)
  expect(() =>
    queue.acquire(
      controller.signal,
      () => {},
      () => {},
    ),
  ).toThrow('Stopped')
})

it('rejects a throwing grant and still retries the remaining queue', async () => {
  vi.useFakeTimers()
  try {
    let available = false
    const queue = new WorkerCapacity(() => available)
    const error = new Error('Thread was deleted while waiting')
    const first = queue.acquire(
      new AbortController().signal,
      () => {
        available = false
        throw error
      },
      () => {},
    )
    const position = vi.fn<(position: number) => void>()
    const granted = vi.fn<() => void>()
    const second = queue.acquire(new AbortController().signal, granted, position)
    available = true
    queue.drain()
    await expect(first).rejects.toBe(error)
    expect(granted).not.toHaveBeenCalled()
    expect(position).toHaveBeenLastCalledWith(1)
    available = true
    await vi.advanceTimersByTimeAsync(1000)
    await second
    expect(granted).toHaveBeenCalledOnce()
  } finally {
    vi.useRealTimers()
  }
})

it('drops failed position updates without leaking a retry or granting a rejected worker', async () => {
  vi.useFakeTimers()
  try {
    let available = false
    const queue = new WorkerCapacity(() => available)
    const granted = vi.fn<() => void>()
    const failed = queue.acquire(new AbortController().signal, granted, () => {
      throw new Error('Task removed')
    })
    await expect(failed).rejects.toThrow('Task removed')
    expect(vi.getTimerCount()).toBe(0)
    available = true
    queue.drain()
    expect(granted).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})

it('admits interactive work ahead of queued background work and wakes via subscribe callback', async () => {
  let available = false
  let triggerRelease: (() => void) | undefined
  const queue = new WorkerCapacity(() => available, {
    subscribe: (onChange) => {
      triggerRelease = onChange
      return () => {
        triggerRelease = undefined
      }
    },
  })
  const order: string[] = []
  const bg = queue.acquire(
    new AbortController().signal,
    () => {
      available = false
      order.push('background')
    },
    () => {},
    'background',
  )
  const interactive = queue.acquire(
    new AbortController().signal,
    () => {
      available = false
      order.push('interactive')
    },
    () => {},
    'interactive',
  )

  available = true
  triggerRelease?.()
  await interactive
  expect(order).toEqual(['interactive'])

  available = true
  queue.notifyAvailable()
  await bg
  expect(order).toEqual(['interactive', 'background'])
  queue.dispose()
})
