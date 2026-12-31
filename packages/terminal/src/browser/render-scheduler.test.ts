import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'
import { RenderScheduler } from './render-scheduler'

let paint: ReturnType<typeof vi.fn<() => void>>
let renders: RenderScheduler
beforeEach(() => {
  vi.useFakeTimers()
  vi.advanceTimersByTime(1000)
  paint = vi.fn<() => void>()
  renders = new RenderScheduler(paint)
})
afterEach(() => {
  renders.dispose()
  vi.useRealTimers()
})

it('collects a passive burst into one paint after 16 ms', () => {
  for (let chunk = 0; chunk < 5; chunk++) {
    renders.output('plain')
    vi.advanceTimersByTime(3)
  }
  expect(paint).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1)
  expect(paint).toHaveBeenCalledOnce()
  vi.advanceTimersByTime(100)
  expect(paint).toHaveBeenCalledOnce()
})

it('paints output within 200 ms of input on the next tick, and later output at the passive pace', () => {
  renders.input()
  vi.advanceTimersByTime(199)
  renders.output('plain')
  vi.advanceTimersByTime(0)
  expect(paint).toHaveBeenCalledOnce()
  vi.advanceTimersByTime(1)
  renders.output('plain')
  vi.advanceTimersByTime(15)
  expect(paint).toHaveBeenCalledOnce()
  vi.advanceTimersByTime(1)
  expect(paint).toHaveBeenCalledTimes(2)
})

it('moves a pending passive paint forward when input makes the next output interactive', () => {
  renders.output('plain')
  renders.input()
  renders.output('plain')
  vi.advanceTimersByTime(0)
  expect(paint).toHaveBeenCalledOnce()
  vi.advanceTimersByTime(16)
  expect(paint).toHaveBeenCalledOnce()
})

it('holds a synchronized update, even for an echo or a view change, and shows it when it ends', () => {
  renders.input()
  renders.output('unfinished')
  renders.viewChanged()
  vi.advanceTimersByTime(300)
  expect(paint).not.toHaveBeenCalled()
  renders.output('finished')
  vi.advanceTimersByTime(0)
  expect(paint).toHaveBeenCalledOnce()
})

it('releases the hold when the mode turns off without an end marker, such as after a reset', () => {
  renders.output('unfinished')
  vi.advanceTimersByTime(100)
  renders.output('plain')
  vi.advanceTimersByTime(0)
  expect(paint).toHaveBeenCalledOnce()
})

it('cancels a pending paint when an update starts, so half a frame is never shown', () => {
  renders.output('plain')
  vi.advanceTimersByTime(10)
  renders.output('unfinished')
  vi.advanceTimersByTime(100)
  expect(paint).not.toHaveBeenCalled()
})

it('stops holding an update that runs past 500 ms until the program ends it', () => {
  renders.output('unfinished')
  vi.advanceTimersByTime(400)
  renders.output('unfinished')
  vi.advanceTimersByTime(99)
  expect(paint).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1)
  expect(paint).toHaveBeenCalledOnce()
  // Still inside the same update: later output follows the normal pace.
  renders.output('unfinished')
  vi.advanceTimersByTime(16)
  expect(paint).toHaveBeenCalledTimes(2)
  renders.output('finished')
  vi.advanceTimersByTime(16)
  expect(paint).toHaveBeenCalledTimes(3)
  // The next update gets its own hold.
  renders.output('unfinished')
  vi.advanceTimersByTime(499)
  expect(paint).toHaveBeenCalledTimes(3)
})

it('limits completed updates to one paint per 16 ms', () => {
  renders.output('finished')
  vi.advanceTimersByTime(0)
  expect(paint).toHaveBeenCalledOnce()
  vi.advanceTimersByTime(4)
  renders.output('finished')
  vi.advanceTimersByTime(11)
  expect(paint).toHaveBeenCalledOnce()
  vi.advanceTimersByTime(1)
  expect(paint).toHaveBeenCalledTimes(2)
})

it('shows finished frames between back-to-back updates that never leave a gap', () => {
  // Every chunk ends one update and starts the next, 10 ms apart.
  renders.output('unfinished')
  for (let chunk = 0; chunk < 10; chunk++) {
    vi.advanceTimersByTime(10)
    renders.output('finished')
    renders.paintIfDue()
    renders.output('unfinished')
  }
  expect(paint).toHaveBeenCalledTimes(5)
})

it('paints at once after the canvas loses its pixels, without ending the hold', () => {
  renders.output('unfinished')
  renders.paintNow()
  expect(paint).toHaveBeenCalledOnce()
  renders.viewChanged()
  vi.advanceTimersByTime(499)
  expect(paint).toHaveBeenCalledOnce()
})

it('paints nothing after disposal', () => {
  renders.output('plain')
  renders.dispose()
  renders.output('unfinished')
  renders.dispose()
  vi.advanceTimersByTime(1000)
  expect(paint).not.toHaveBeenCalled()
})
