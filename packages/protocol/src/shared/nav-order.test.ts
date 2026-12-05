import { expect, it } from 'vite-plus/test'
import { moveNavItem, orderNavItems } from './nav-order.js'

it('orders navigation items by saved order and keeps unknown items in original order', () => {
  const items = [{ id: 'tasks' }, { id: 'pulls' }, { id: 'issues' }, { id: 'jobs' }]
  expect(orderNavItems(items, ['issues', 'tasks']).map((i) => i.id)).toEqual([
    'issues',
    'tasks',
    'pulls',
    'jobs',
  ])
  expect(orderNavItems(items, []).map((i) => i.id)).toEqual(['tasks', 'pulls', 'issues', 'jobs'])
})

it('moves navigation items up and down within bounds', () => {
  expect(moveNavItem(['a', 'b', 'c'], 'b', 'up')).toEqual(['b', 'a', 'c'])
  expect(moveNavItem(['a', 'b', 'c'], 'b', 'down')).toEqual(['a', 'c', 'b'])
  expect(moveNavItem(['a', 'b', 'c'], 'a', 'up')).toEqual(['a', 'b', 'c'])
  expect(moveNavItem(['a', 'b', 'c'], 'c', 'down')).toEqual(['a', 'b', 'c'])
})
