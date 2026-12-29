import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'
import { createThreadJump, jumpHoldMs, visibleJumpKeys } from './thread-jump'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

const press = (key: string, changes = {}) => ({
  key,
  code: /^\d$/.test(key) ? `Digit${key}` : key,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  repeat: false,
  ...changes,
})
function setup(mac = false) {
  const show = vi.fn()
  const jump = vi.fn()
  return {
    show,
    jump,
    controller: createThreadJump({ mac, keys: () => ['first', 'second', 'third'], show, jump }),
  }
}

it('numbers only rows inside the list, up to nine', () => {
  const rows = Array.from({ length: 14 }, (_, index) => ({
    key: String(index),
    top: index * 40,
    bottom: index * 40 + 40,
  }))
  expect(visibleJumpKeys(rows, { top: 80, bottom: 600 })).toEqual([
    '2',
    '3',
    '4',
    '5',
    '6',
    '7',
    '8',
    '9',
    '10',
  ])
  expect(visibleJumpKeys(rows, { top: 0, bottom: 80 })).toEqual(['0', '1'])
})

it('shows numbers after the hold, jumps, and clears on release', () => {
  const { controller, show, jump } = setup()
  controller.keydown(press('Control', { ctrlKey: true }))
  vi.advanceTimersByTime(jumpHoldMs - 1)
  expect(show).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1)
  expect(show).toHaveBeenLastCalledWith(['first', 'second', 'third'])
  expect(controller.keydown(press('3', { ctrlKey: true }))).toBe(true)
  expect(jump).toHaveBeenCalledWith('third')
  controller.keyup({ key: 'Control' })
  expect(show).toHaveBeenLastCalledWith([])
})

it('leaves a quick chord to its own shortcut', () => {
  const { controller, show, jump } = setup()
  controller.keydown(press('Control', { ctrlKey: true }))
  expect(controller.keydown(press('1', { ctrlKey: true }))).toBe(false)
  vi.advanceTimersByTime(jumpHoldMs)
  expect(show).not.toHaveBeenCalled()
  expect(jump).not.toHaveBeenCalled()
})

it('ignores a digit without a thread and hides the numbers for another chord', () => {
  const { controller, show, jump } = setup()
  controller.keydown(press('Control', { ctrlKey: true }))
  vi.advanceTimersByTime(jumpHoldMs)
  expect(controller.keydown(press('8', { ctrlKey: true }))).toBe(false)
  expect(jump).not.toHaveBeenCalled()
  expect(show).toHaveBeenLastCalledWith([])
})

it('uses Cmd on Apple computers and leaves Ctrl alone', () => {
  const { controller, show } = setup(true)
  controller.keydown(press('Control', { ctrlKey: true }))
  vi.advanceTimersByTime(jumpHoldMs)
  expect(show).not.toHaveBeenCalled()
  controller.keydown(press('Meta', { metaKey: true }))
  vi.advanceTimersByTime(jumpHoldMs)
  expect(show).toHaveBeenCalledOnce()
})
