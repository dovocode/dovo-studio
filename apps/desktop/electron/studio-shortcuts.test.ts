import { expect, it, vi } from 'vite-plus/test'
import { dispatchStudioShortcut, studioShortcuts } from './studio-shortcuts'

it('opens a friction report or focuses the Decision Deck without resolving a decision', () => {
  const bindings = new Map<string, () => void>()
  const report = vi.fn<() => void>()
  const navigate = vi.fn<() => void>()
  const keys = studioShortcuts(
    {
      register: (key, action) => {
        bindings.set(key, action)
        return true
      },
      unregister: (key) => {
        bindings.delete(key)
      },
    },
    (action) => dispatchStudioShortcut(action, report, navigate),
  )
  keys.configure(true)
  bindings.get('CommandOrControl+Shift+.')!()
  expect(report).toHaveBeenCalledOnce()
  expect(navigate).not.toHaveBeenCalled()
  bindings.get('CommandOrControl+Alt+A')!()
  expect(navigate.mock.calls).toEqual([[{ viewId: 'decision-deck' }]])
  keys.configure(false)
  expect(bindings.size).toBe(0)
  keys.configure(true)
  expect(bindings.size).toBe(2)
  keys.dispose()
  expect(bindings.size).toBe(0)
})

it('preserves shortcuts owned by another app and does not register twice', () => {
  const register = vi.fn<(key: string) => boolean>((key) => key.endsWith('.'))
  const unregister = vi.fn<(key: string) => void>()
  const keys = studioShortcuts({ register, unregister }, () => {})
  expect(keys.configure(true)).toEqual(['CommandOrControl+Alt+A'])
  expect(keys.configure(true)).toEqual(['CommandOrControl+Alt+A'])
  keys.dispose()
  keys.dispose()
  expect(register.mock.calls.map(([key]) => key)).toEqual([
    'CommandOrControl+Shift+.',
    'CommandOrControl+Alt+A',
    'CommandOrControl+Alt+A',
  ])
  expect(unregister.mock.calls).toEqual([['CommandOrControl+Shift+.']])
})
