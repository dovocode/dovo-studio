import type { ClickCount, TerminalPoint } from './types'

/** Rows count from the oldest line of scrollback. `end.x` is exclusive. */
export type SelectionRange = { start: TerminalPoint; end: TerminalPoint }
export type SelectionUnit = 'cell' | 'word' | 'line'
/** What the first press selected. Dragging and Shift+click extend from here by whole units. */
export type SelectionGesture = { unit: SelectionUnit; origin: SelectionRange }

export const SELECTION_UNITS: Record<ClickCount, SelectionUnit> = {
  1: 'cell',
  2: 'word',
  3: 'line',
}

export type SelectionGrid = {
  cols: number
  /** Cell text. Blank cells are a space, and the second half of a wide character is empty. */
  text(x: number, y: number): string
  /** Whether the logical line continues on the row after `y`. */
  wrapped(y: number): boolean
}

// Path and address characters such as / . : @ stay inside a word.
const WORD_BOUNDARY = /^[\s'"`│|,;()[\]{}<>]/u

export function unitRange(
  grid: SelectionGrid,
  point: TerminalPoint,
  unit: SelectionUnit,
): SelectionRange {
  if (unit === 'cell') return { start: point, end: point }
  return unit === 'word' ? wordRange(grid, point) : lineRange(grid, point.y)
}

export function joinRanges(a: SelectionRange, b: SelectionRange): SelectionRange {
  return {
    start: isBefore(b.start, a.start) ? b.start : a.start,
    end: isBefore(a.end, b.end) ? b.end : a.end,
  }
}

function isBefore(a: TerminalPoint, b: TerminalPoint) {
  return a.y < b.y || (a.y === b.y && a.x < b.x)
}

function lineRange(grid: SelectionGrid, row: number): SelectionRange {
  let first = row
  let last = row
  while (first > 0 && grid.wrapped(first - 1)) first--
  while (grid.wrapped(last)) last++
  return { start: { x: 0, y: first }, end: { x: grid.cols, y: last } }
}

function wordRange(grid: SelectionGrid, point: TerminalPoint): SelectionRange {
  let start = { x: Math.min(point.x, grid.cols - 1), y: point.y }
  while (start.x > 0 && grid.text(start.x, start.y) === '') start = { ...start, x: start.x - 1 }
  let last = start
  const inWord = ({ x, y }: TerminalPoint) => !WORD_BOUNDARY.test(grid.text(x, y))
  if (inWord(start)) {
    for (
      let cell = previousCell(grid, start);
      cell && inWord(cell);
      cell = previousCell(grid, cell)
    )
      start = cell
    for (let cell = nextCell(grid, last); cell && inWord(cell); cell = nextCell(grid, cell))
      last = cell
  }
  return { start, end: { x: last.x + 1, y: last.y } }
}

function previousCell(grid: SelectionGrid, { x, y }: TerminalPoint): TerminalPoint | undefined {
  if (x > 0) return { x: x - 1, y }
  return y > 0 && grid.wrapped(y - 1) ? { x: grid.cols - 1, y: y - 1 } : undefined
}

function nextCell(grid: SelectionGrid, { x, y }: TerminalPoint): TerminalPoint | undefined {
  if (x + 1 < grid.cols) return { x: x + 1, y }
  return grid.wrapped(y) ? { x: 0, y: y + 1 } : undefined
}
