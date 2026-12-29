import { expect, it, vi } from 'vite-plus/test'
import { createHostSlot, createSurfaceState } from './single-host'

it('shows one surface when two views can host it, and hands over when one closes', () => {
  const slot = createHostSlot()
  const threads = Symbol('threads')
  const workspace = Symbol('workspace')
  const detach = slot.attach(threads)
  slot.attach(workspace)
  expect(slot.current()).toBe(threads)
  detach()
  expect(slot.current()).toBe(workspace)
})

it('keeps the open value while its host changes', () => {
  const slot = createHostSlot()
  const rename = createSurfaceState<{ taskId: string }>()
  const target = { taskId: 'fix' }
  const detach = slot.attach(Symbol('list'))
  rename.open(target)
  detach()
  expect(rename.current()).toBe(target)
})

it('tells every subscriber when the surface opens and closes', () => {
  const state = createSurfaceState<string>()
  const listener = vi.fn()
  const stop = state.subscribe(listener)
  state.open('preview')
  state.close()
  stop()
  state.open('later')
  expect(listener).toHaveBeenCalledTimes(2)
})
