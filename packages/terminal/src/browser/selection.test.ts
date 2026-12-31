import { expect, it } from 'vite-plus/test'
import { joinRanges, unitRange, type SelectionGrid, type SelectionRange } from './selection'

/** Rows of a fixed width. `\` at the end of a row marks a soft wrap. `中` takes two cells. */
function gridOf(rows: string[]): SelectionGrid {
  const cells = rows.map((row) =>
    Array.from(row.replace(/\\$/, '')).flatMap((char) => (char === '中' ? [char, ''] : [char])),
  )
  return {
    cols: Math.max(...cells.map((row) => row.length)),
    text: (x, y) => cells[y]?.[x] ?? ' ',
    wrapped: (y) => rows[y]?.endsWith('\\') ?? false,
  }
}
const range = (startX: number, startY: number, endX: number, endY: number): SelectionRange => ({
  start: { x: startX, y: startY },
  end: { x: endX, y: endY },
})

it('selects a path as one word and stops at brackets and quotes', () => {
  const grid = gridOf(['see (src/app.ts:12) "ok"'])
  expect(unitRange(grid, { x: 8, y: 0 }, 'word')).toEqual(range(5, 0, 18, 0))
  expect(unitRange(grid, { x: 21, y: 0 }, 'word')).toEqual(range(21, 0, 23, 0))
})

it('selects only the pressed cell between words', () => {
  expect(unitRange(gridOf(['a  b']), { x: 1, y: 0 }, 'word')).toEqual(range(1, 0, 2, 0))
})

it('selects wide characters from either half', () => {
  const grid = gridOf(['a 中中 b'])
  for (const x of [2, 3, 4, 5])
    expect(unitRange(grid, { x, y: 0 }, 'word')).toEqual(range(2, 0, 6, 0))
})

it('follows words and lines across soft wraps, but not across line breaks', () => {
  const grid = gridOf(['done', 'x abc\\', 'defgh\\', 'ij  k', 'next '])
  expect(unitRange(grid, { x: 1, y: 2 }, 'word')).toEqual(range(2, 1, 2, 3))
  expect(unitRange(grid, { x: 1, y: 2 }, 'line')).toEqual(range(0, 1, 5, 3))
  expect(unitRange(grid, { x: 0, y: 4 }, 'line')).toEqual(range(0, 4, 5, 4))
})

it('keeps the first word selected while dragging in either direction', () => {
  const grid = gridOf(['one two three'])
  const origin = unitRange(grid, { x: 5, y: 0 }, 'word')
  expect(joinRanges(origin, unitRange(grid, { x: 9, y: 0 }, 'word'))).toEqual(range(4, 0, 13, 0))
  expect(joinRanges(origin, unitRange(grid, { x: 1, y: 0 }, 'word'))).toEqual(range(0, 0, 7, 0))
})

it('orders a cell selection that is dragged backwards', () => {
  const grid = gridOf(['one two', 'three  '])
  const origin = unitRange(grid, { x: 3, y: 1 }, 'cell')
  expect(joinRanges(origin, unitRange(grid, { x: 5, y: 0 }, 'cell'))).toEqual(range(5, 0, 3, 1))
})
