export type TableRow = { id: string; cells: Record<string, unknown> }
export type TableSort = { key: string; descending: boolean }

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

/** Rows that are new or have another value since the previous data. */
export function changedRowIds(previous: readonly TableRow[], next: readonly TableRow[]) {
  const before = new Map(previous.map((row) => [row.id, JSON.stringify(row.cells)]))
  return new Set(
    next.filter((row) => before.get(row.id) !== JSON.stringify(row.cells)).map(({ id }) => id),
  )
}
