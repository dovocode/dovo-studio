import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'
import { createThreadJump, THREAD_JUMP_HOLD_MS, type ThreadJumpTarget } from './thread-jump'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

const threads = Array.from({ length: 12 }, (_, index) => ({
  key: `mac:${index + 1}`,
  runtimeId: 'mac',
  taskId: `${index + 1}`,
}))

const opened: string[] = []
const open = (target: ThreadJumpTarget) => void opened.push(target.taskId)
beforeEach(() => void opened.splice(0))

it('numbers the first nine threads after the hold and clears them on release', () => {
  const jump = createThreadJump()
  jump.offer(threads, open)
  jump.hold(true)
  vi.advanceTimersByTime(THREAD_JUMP_HOLD_MS - 1)
  expect(jump.number('mac:3')).toBeUndefined()
  vi.advanceTimersByTime(1)
  expect(jump.number('mac:1')).toBe(1)
  expect(jump.number('mac:9')).toBe(9)
  expect(jump.number('mac:10')).toBeUndefined()
  jump.hold(false)
  expect(jump.number('mac:3')).toBeUndefined()
})

it('does not show numbers for a quick shortcut', () => {
  const jump = createThreadJump()
  const changed = vi.fn()
  jump.subscribe(changed)
  jump.offer(threads, open)
  jump.hold(true)
  vi.advanceTimersByTime(100)
  jump.hold(false)
  vi.runAllTimers()
  expect(changed).not.toHaveBeenCalled()
})

it('opens the numbered thread, also before the numbers appear', () => {
  const jump = createThreadJump()
  jump.offer(threads.slice(0, 3), open)
  jump.hold(true)
  jump.select(3)
  expect(opened).toEqual(['3'])
  vi.runAllTimers()
  expect(jump.number('mac:1')).toBeUndefined()
  jump.select(4)
  expect(opened).toEqual(['3'])
})

it('renumbers the list while the key stays down', () => {
  const jump = createThreadJump()
  const leave = jump.offer(threads.slice(0, 2), open)
  jump.hold(true)
  vi.runAllTimers()
  leave()
  jump.offer([threads[1]!, threads[0]!], open)
  expect(jump.number('mac:2')).toBe(1)
})

it('forgets a list that went away, but keeps the list that replaced it', () => {
  const jump = createThreadJump()
  const leaveFirst = jump.offer(threads.slice(0, 1), open)
  const leaveSecond = jump.offer(threads.slice(1, 2), open)
  leaveFirst()
  jump.select(1)
  expect(opened).toEqual(['2'])
  leaveSecond()
  jump.select(1)
  expect(opened).toEqual(['2'])
})
