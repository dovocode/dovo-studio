import { expect, it } from 'vite-plus/test'
import { createActivityVersions } from './activity-versions.js'

const event = (id: string, payload = '{}') => ({
  id,
  time: '2026-12-25T10:00:00.000Z',
  kind: 'tool',
  scope: 'task',
  summary: 'Command',
  payload,
})

it('gives equal lists one cursor and finds an earlier list by its cursor', () => {
  const versions = createActivityVersions()
  const first = versions.record([event('a')])
  expect(versions.record([event('a')])).toBe(first)
  const second = versions.record([event('b'), event('a')])
  expect(second.cursor).not.toBe(first.cursor)
  expect(second.events[1]).toBe(first.events[0])
  expect(versions.find([first.cursor])?.events).toEqual([event('a')])
  expect(versions.find(['another-process.1'])).toBeUndefined()
  expect(createActivityVersions().find([first.cursor])).toBeUndefined()
})

it('forgets the oldest lists beyond its count and size limits', () => {
  const counted = createActivityVersions()
  const cursors = Array.from(
    { length: 33 },
    (_, index) => counted.record([event('a', `${index}`)]).cursor,
  )
  expect(counted.find([cursors[0]!])).toBeUndefined()
  expect(counted.find([cursors[1]!])).toBeDefined()

  const sized = createActivityVersions()
  const old = sized.record([event('a', 'x'.repeat(600_000))])
  const latest = sized.record([event('a', 'y'.repeat(600_000))])
  expect(sized.find([old.cursor])).toBeUndefined()
  expect(sized.find([latest.cursor])).toBeDefined()
  const oversized = sized.record([event('a', 'z'.repeat(1_200_000))])
  expect(sized.find([oversized.cursor, latest.cursor])).toBeUndefined()
})
