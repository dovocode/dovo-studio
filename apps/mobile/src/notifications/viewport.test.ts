import { expect, it, vi } from 'vite-plus/test'
import { createNotificationViewport, type Rectangle, type Measure } from './viewport'
import { blockAccessibleNotificationInputs, shouldAlertForNotification } from './visibility'

it('alerts when scrolled away, and suppresses only cards fully visible after scrolling back', () => {
  const viewport = createNotificationViewport((callback) =>
    callback({ x: 0, y: 0, width: 300, height: 400 }),
  )
  const first = {
    runtimeId: 'host',
    taskId: 'thread',
    inputId: 'one',
    inputType: 'approval' as const,
  }
  const second = { ...first, inputId: 'two' }
  let firstRect = { x: 10, y: 40, width: 280, height: 150 }
  let secondRect = { x: 10, y: 220, width: 280, height: 150 }
  const removeFirst = viewport.observe(first, (callback) => callback(firstRect))
  const removeSecond = viewport.observe(second, (callback) => callback(secondRect))
  const alert = (input: typeof first) =>
    shouldAlertForNotification({ ...input, kind: 'input' }, true)
  expect(alert(first)).toBe(false)
  expect(alert(second)).toBe(false)
  firstRect = { ...firstRect, y: -120 }
  secondRect = { ...secondRect, y: 60 }
  viewport.refresh()
  expect(alert(first)).toBe(true)
  expect(alert(second)).toBe(false)
  const close = blockAccessibleNotificationInputs()
  expect(alert(second)).toBe(true)
  close()
  firstRect = { ...firstRect, y: 40 }
  secondRect = { ...secondRect, y: 370 }
  viewport.refresh()
  expect(alert(first)).toBe(false)
  expect(alert(second)).toBe(true)
  removeFirst()
  removeSecond()
})

it('rejects stale and missing measurements, including after unmount', () => {
  const callbacks: Array<(rectangle: Rectangle) => void> = []
  const viewport = createNotificationViewport((callback) => callbacks.push(callback))
  const input = {
    runtimeId: 'host',
    taskId: 'thread',
    inputId: 'question',
    inputType: 'question' as const,
  }
  const rect = { x: 0, y: 0, width: 100, height: 100 }
  let cardCallback: ((rectangle: Rectangle) => void) | undefined
  const remove = viewport.observe(input, (callback) => {
    cardCallback = callback
  })
  const alert = () => shouldAlertForNotification({ ...input, kind: 'input' }, true)
  expect(alert()).toBe(true)
  callbacks[0](rect)
  viewport.refresh()
  cardCallback?.(rect)
  expect(alert()).toBe(true)
  callbacks[1](rect)
  cardCallback?.(rect)
  expect(alert()).toBe(false)
  viewport.refresh()
  expect(alert()).toBe(true)
  callbacks[2](rect)
  remove()
  cardCallback?.(rect)
  expect(alert()).toBe(true)
})

it('does not cross the native measurement bridge when no notification cards are present', () => {
  const measure = vi.fn<Measure>()
  const viewport = createNotificationViewport(measure)
  viewport.refresh()
  viewport.refresh()
  expect(measure).not.toHaveBeenCalled()
  const remove = viewport.observe(
    { runtimeId: 'host', taskId: 'task', inputId: 'input', inputType: 'question' },
    () => {},
  )
  expect(measure).toHaveBeenCalledTimes(1)
  remove()
  viewport.refresh()
  expect(measure).toHaveBeenCalledTimes(1)
})

it('coalesces scheduled scroll refreshes and flushes immediately on explicit refresh', () => {
  vi.useFakeTimers()
  try {
    const measure = vi.fn<Measure>((callback) => callback({ x: 0, y: 0, width: 300, height: 400 }))
    const viewport = createNotificationViewport(measure)
    viewport.scheduleRefresh(150)
    vi.advanceTimersByTime(200)
    expect(measure).not.toHaveBeenCalled()
    const remove = viewport.observe(
      { runtimeId: 'host', taskId: 'task', inputId: 'input', inputType: 'question' },
      (callback) => callback({ x: 10, y: 10, width: 200, height: 100 }),
    )
    expect(measure).toHaveBeenCalledTimes(1)
    viewport.scheduleRefresh(150)
    viewport.scheduleRefresh(150)
    viewport.scheduleRefresh(150)
    vi.advanceTimersByTime(149)
    expect(measure).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1)
    expect(measure).toHaveBeenCalledTimes(2)
    viewport.scheduleRefresh(150)
    viewport.refresh()
    expect(measure).toHaveBeenCalledTimes(3)
    vi.advanceTimersByTime(200)
    expect(measure).toHaveBeenCalledTimes(3)
    remove()
  } finally {
    vi.useRealTimers()
  }
})
