import { it, expect } from 'vite-plus/test'
import { commentPosition } from './comment-position'

it('maps known insertions above an unchanged comment, including undo and ambiguity', () => {
  const source = Array.from({ length: 18 }, (_, i) => 'line ' + (i + 1)).join('\n')
  const next = 'new\nmore\nextra\n' + source
  const c = { start: 10, end: 12, excerpt: 'line 10\nline 11\nline 12', side: 'additions' as const }
  const moved = commentPosition(c, source, next)!
  expect([moved.start, moved.end]).toEqual([13, 15])
  expect(commentPosition(moved, next, source)).toEqual(c)
  expect(commentPosition(c, source, next.replace('line 11', 'edited'))).toBeUndefined()
  expect(commentPosition(c, source, c.excerpt + '\n' + source)).toBeUndefined()
  expect(commentPosition({ ...c, side: 'deletions' }, source, next)).toBeUndefined()
})
