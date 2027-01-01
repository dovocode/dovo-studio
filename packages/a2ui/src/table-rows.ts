export type TableRow = { id: string; cells: Record<string, unknown> }
export type TableSort = { key: string; descending: boolean }
export type TableColumnSpec = { key: string; label: string }

export function visibleRows<Row extends TableRow>(
  rows: readonly Row[],
  columns: readonly { key: string }[],
  query: string,
  sort?: TableSort,
): Row[] {
  const wanted = query.toLocaleLowerCase()
  const matches = rows.filter((row) =>
    columns.some(({ key }) =>
      String(row.cells[key] ?? '')
        .toLocaleLowerCase()
        .includes(wanted),
    ),
  )
  if (!sort) return matches
  return matches.sort((a, b) => {
    const first = a.cells[sort.key]
    const second = b.cells[sort.key]
    const comparison =
      typeof first === 'number' && typeof second === 'number'
        ? first - second
        : String(first ?? '').localeCompare(String(second ?? ''), undefined, { numeric: true })
    return sort.descending ? -comparison : comparison
  })
}

function deepEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true
  if (typeof left !== typeof right || left === null || right === null) return false
  if (typeof left !== 'object') return false
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false
    for (let i = 0; i < left.length; i += 1) {
      if (!deepEqual(left[i], right[i])) return false
    }
    return true
  }
  const leftObj = left as Record<string, unknown>
  const rightObj = right as Record<string, unknown>
  const leftKeys = Object.keys(leftObj)
  const rightKeys = Object.keys(rightObj)
  if (leftKeys.length !== rightKeys.length) return false
  for (const key of leftKeys) {
    if (!Object.prototype.hasOwnProperty.call(rightObj, key)) return false
    if (!deepEqual(leftObj[key], rightObj[key])) return false
  }
  return true
}

/** Rows that are new or have another value since the previous data (using structural equality). */
export function changedRowIds(previous: readonly TableRow[], next: readonly TableRow[]) {
  const before = new Map(previous.map((row) => [row.id, row.cells]))
  const changed = new Set<string>()
  for (const row of next) {
    const prevCells = before.get(row.id)
    if (prevCells === undefined || !deepEqual(prevCells, row.cells)) {
      changed.add(row.id)
    }
  }
  return changed
}

function escapeCsvCell(value: unknown): string {
  const raw =
    value === null || value === undefined
      ? ''
      : typeof value === 'object'
        ? JSON.stringify(value)
        : String(value)
  if (/[",\r\n]/.test(raw)) return `"${raw.replaceAll('"', '""')}"`
  return raw
}

export function serializeTableCsv(
  rows: readonly TableRow[],
  columns: readonly TableColumnSpec[],
): string {
  const header = columns.map((col) => escapeCsvCell(col.label)).join(',')
  const body = rows.map((row) => columns.map((col) => escapeCsvCell(row.cells[col.key])).join(','))
  return [header, ...body].join('\n')
}

export function serializeTableJson(
  rows: readonly TableRow[],
  columns: readonly TableColumnSpec[],
): string {
  const projected = rows.map((row) => {
    const out: Record<string, unknown> = {}
    for (const col of columns) out[col.key] = row.cells[col.key] ?? null
    return out
  })
  return JSON.stringify(projected, null, 2)
}
