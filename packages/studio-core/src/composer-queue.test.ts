import { expect, it } from 'vite-plus/test'
import {
  applyQueueOrderOverlay,
  hasSteeringQueueItem,
  isTaskQueuePaused,
  reorderQueueIds,
} from './composer-queue'

it('computes paused and steering queue states cleanly', () => {
  expect(isTaskQueuePaused({ queuePaused: false, queue: [] })).toBe(false)
  expect(isTaskQueuePaused({ queuePaused: true, queue: [] })).toBe(true)
  expect(
    isTaskQueuePaused({
      queuePaused: false,
      queue: [{ id: '1', role: 'user', text: 'Next', createdAt: '', paused: true }],
    }),
  ).toBe(true)
  expect(
    hasSteeringQueueItem([{ id: '1', role: 'user', text: 'Steer', createdAt: '', steering: true }]),
  ).toBe(true)
  expect(hasSteeringQueueItem([{ id: '1', role: 'user', text: 'Normal', createdAt: '' }])).toBe(
    false,
  )
})

it('applies optimistic queue order overlays without dropping trailing items', () => {
  const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }]
  expect(applyQueueOrderOverlay(items, null).map((item) => item.id)).toEqual(['a', 'b', 'c', 'd'])
  expect(applyQueueOrderOverlay(items, ['c', 'a', 'b']).map((item) => item.id)).toEqual([
    'c',
    'a',
    'b',
    'd',
  ])
})

it('reorders queue IDs safely across valid and out-of-range target indices', () => {
  expect(reorderQueueIds(['a', 'b', 'c'], 'c', 0)).toEqual(['c', 'a', 'b'])
  expect(reorderQueueIds(['a', 'b', 'c'], 'a', 99)).toEqual(['b', 'c', 'a'])
  expect(reorderQueueIds(['a', 'b', 'c'], 'missing', 1)).toEqual(['a', 'b', 'c'])
})
