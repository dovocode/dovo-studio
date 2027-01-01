import { describe, expect, it } from 'vite-plus/test'
import { changedRowIds, serializeTableCsv, serializeTableJson, visibleRows } from './table-rows'

describe('a2ui table-rows (#123)', () => {
  it('detects row updates via structural equality regardless of key order', () => {
    const prev = [
      { id: '1', cells: { a: 1, b: { x: 1, y: 2 }, tags: ['one', 'two'] } },
      { id: '2', cells: { a: 2, b: 'old' } },
    ]
    const next = [
      { id: '1', cells: { b: { y: 2, x: 1 }, tags: ['one', 'two'], a: 1 } },
      { id: '2', cells: { a: 2, b: 'new' } },
      { id: '3', cells: { a: 3 } },
    ]
    const changed = changedRowIds(prev, next)
    expect(changed.has('1')).toBe(false)
    expect(changed.has('2')).toBe(true)
    expect(changed.has('3')).toBe(true)
  })

  it('serializes visible rows to RFC-4180 CSV and projected JSON', () => {
    const columns = [
      { key: 'name', label: 'Name' },
      { key: 'note', label: 'Note, "Quoted"' },
    ]
    const rows = [
      { id: '1', cells: { name: 'Alpha', note: 'hello, "world"', hidden: 'skip' } },
      { id: '2', cells: { name: 'Beta', note: 'line1\nline2', hidden: 'skip' } },
    ]
    const csv = serializeTableCsv(rows, columns)
    expect(csv).toBe('Name,"Note, ""Quoted"""\nAlpha,"hello, ""world"""\nBeta,"line1\nline2"')

    const json = JSON.parse(serializeTableJson(rows, columns)) as Array<Record<string, unknown>>
    expect(json).toEqual([
      { name: 'Alpha', note: 'hello, "world"' },
      { name: 'Beta', note: 'line1\nline2' },
    ])

    const sorted = visibleRows(rows, columns, 'alpha', { key: 'name', descending: false })
    expect(sorted.map((r) => r.id)).toEqual(['1'])
  })
})
