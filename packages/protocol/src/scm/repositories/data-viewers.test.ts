import { describe, expect, it } from 'vite-plus/test'
import {
  applyTableCellEdit,
  delimiterForPath,
  diffJupyterNotebooks,
  parseDelimitedTable,
  parseJupyterNotebook,
  serializeDelimitedTable,
  sortDelimitedTable,
} from './data-viewers.js'

describe('Rich data viewers (CSV/TSV editor + Jupyter notebook viewer)', () => {
  it('round-trips quoted CSV edits, sorting, and TSV detection cleanly', () => {
    const csv = 'name,score\r\n"Alice, A",10\r\nBob,2\r\n'
    const parsed = parseDelimitedTable(csv)
    expect(parsed.delimiter).toBe(',')
    expect(parsed.lineEnding).toBe('\r\n')
    expect(parsed.editable).toBe(true)

    const edited = applyTableCellEdit(parsed, 1, 1, '25')
    const sorted = sortDelimitedTable(edited, 1, 'desc')
    expect(sorted.rows[0]![0]).toBe('Bob')
    const serialized = serializeDelimitedTable(sorted)
    expect(serialized).toContain('"Alice, A",10')
    expect(serialized).toContain('\r\n')
  })

  it('ignores commas inside quoted TSV headers and infers delimiter from file path', () => {
    const tsv = '"Last, First, Middle"\tScore\n"Doe, Jane, A"\t42'
    const parsed = parseDelimitedTable(tsv)
    expect(parsed.delimiter).toBe('\t')
    expect(parsed.headers).toEqual(['Last, First, Middle', 'Score'])
    expect(parsed.rows).toEqual([['Doe, Jane, A', '42']])

    expect(delimiterForPath('report.tsv')).toBe('\t')
    expect(delimiterForPath('report.CSV')).toBe(',')
    expect(delimiterForPath('notes.txt')).toBeUndefined()
  })

  it('preserves a trailing single-column quoted empty string record without trailing newline', () => {
    const csv = 'h\nx\n""'
    const parsed = parseDelimitedTable(csv)
    expect(parsed.headers).toEqual(['h'])
    expect(parsed.rows).toEqual([['x'], ['']])

    const edited = applyTableCellEdit(parsed, 0, 0, 'y')
    const serialized = serializeDelimitedTable(edited)
    expect(serialized).toBe('h\ny\n""')
    expect(parseDelimitedTable(serialized).rows).toEqual([['y'], ['']])
  })

  it('parses Jupyter cells, strips XSS scripts, and computes semantic cell diffs', () => {
    const nb1 = JSON.stringify({
      nbformat: 4,
      metadata: { language_info: { name: 'python' } },
      cells: [
        { id: 'c1', cell_type: 'markdown', source: ['# Title\n<script>alert(1)</script>Safe'] },
        {
          id: 'c2',
          cell_type: 'code',
          execution_count: 1,
          source: ['print(1)'],
          outputs: [{ output_type: 'stream', name: 'stdout', text: ['1\n'] }],
        },
      ],
    })
    const nb2 = JSON.stringify({
      nbformat: 4,
      metadata: { language_info: { name: 'python' } },
      cells: [
        { id: 'c1', cell_type: 'markdown', source: ['# Title\nSafe'] },
        { id: 'c2', cell_type: 'code', execution_count: 2, source: ['print(2)'], outputs: [] },
        { id: 'c3', cell_type: 'code', execution_count: null, source: ['x = 3'], outputs: [] },
      ],
    })

    const parsed = parseJupyterNotebook(nb1)!
    expect(parsed.language).toBe('python')
    expect(parsed.cells[0]!.source).not.toContain('<script>')
    expect(parsed.cells[1]!.outputs[0]).toMatchObject({ kind: 'stream', text: '1\n' })

    const diff = diffJupyterNotebooks(nb1, nb2)
    expect(diff.map((d) => d.status)).toEqual(['unchanged', 'modified', 'added'])
  })
})
