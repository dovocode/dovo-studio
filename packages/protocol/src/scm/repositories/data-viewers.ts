export const CSV_EDIT_MAX_ROWS = 50_000

export interface DelimitedTable {
  delimiter: ',' | '\t'
  lineEnding: '\r\n' | '\n'
  headers: string[]
  rows: string[][]
  editable: boolean
  readOnlyReason?: string
}

/** Infer CSV vs TSV delimiter from a file path when the extension is known. */
export function delimiterForPath(filePath?: string): ',' | '\t' | undefined {
  if (!filePath) return undefined
  const lower = filePath.toLowerCase()
  if (lower.endsWith('.tsv')) return '\t'
  if (lower.endsWith('.csv')) return ','
  return undefined
}

/** Count unquoted delimiter candidates on the first logical RFC 4180 record. */
function detectDelimiter(text: string): ',' | '\t' {
  let inQuotes = false
  let commas = 0
  let tabs = 0
  let atCellStart = true
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          i++
        } else {
          inQuotes = false
        }
      }
      continue
    }
    if (ch === '"' && atCellStart) {
      inQuotes = true
      atCellStart = false
    } else if (ch === ',') {
      commas++
      atCellStart = true
    } else if (ch === '\t') {
      tabs++
      atCellStart = true
    } else if (ch === '\r' || ch === '\n') {
      break
    } else {
      atCellStart = false
    }
  }
  return tabs > commas ? '\t' : ','
}

/** RFC 4180 compliant CSV/TSV parser preserving delimiter and line ending for lossless round-trip edits. */
export function parseDelimitedTable(text: string, forcedDelimiter?: ',' | '\t'): DelimitedTable {
  const lineEnding: '\r\n' | '\n' = text.includes('\r\n') ? '\r\n' : '\n'
  const delimiter: ',' | '\t' = forcedDelimiter ?? detectDelimiter(text)

  const parsed: string[][] = []
  let row: string[] = []
  let cell = ''
  let inQuotes = false
  let cellTouched = false

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        cell += ch
      }
      continue
    }
    if (ch === '"' && cell.length === 0 && !cellTouched) {
      inQuotes = true
      cellTouched = true
    } else if (ch === delimiter) {
      row.push(cell)
      cell = ''
      cellTouched = false
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++
      row.push(cell)
      parsed.push(row)
      row = []
      cell = ''
      cellTouched = false
    } else if (ch === '\n') {
      row.push(cell)
      parsed.push(row)
      row = []
      cell = ''
      cellTouched = false
    } else {
      cell += ch
      cellTouched = true
    }
  }
  if (cell.length > 0 || row.length > 0 || cellTouched) {
    row.push(cell)
    parsed.push(row)
  }

  const headers = parsed[0] ?? []
  const bodyRows = parsed.slice(1)
  const editable = bodyRows.length <= CSV_EDIT_MAX_ROWS
  return {
    delimiter,
    lineEnding,
    headers,
    rows: editable ? bodyRows : bodyRows.slice(0, 500),
    editable,
    ...(editable
      ? {}
      : {
          readOnlyReason: `File has ${bodyRows.length} rows (above the ${CSV_EDIT_MAX_ROWS}-row editor limit). Showing first 500 rows read-only.`,
        }),
  }
}

function escapeCsvCell(value: string, delimiter: ',' | '\t'): string {
  if (
    value.includes(delimiter) ||
    value.includes('"') ||
    value.includes('\n') ||
    value.includes('\r')
  ) {
    return `"${value.replace(/"/g, '""')}"`
  }
  return value
}

export function serializeDelimitedTable(table: DelimitedTable): string {
  const allRows = [table.headers, ...table.rows]
  return allRows
    .map((r) => {
      if (r.length === 1 && r[0] === '') return '""'
      return r.map((cell) => escapeCsvCell(cell, table.delimiter)).join(table.delimiter)
    })
    .join(table.lineEnding)
}

export function applyTableCellEdit(
  table: DelimitedTable,
  rowIndex: number,
  colIndex: number,
  value: string,
): DelimitedTable {
  if (!table.editable) throw new Error(table.readOnlyReason ?? 'Table is read-only.')
  const rows = table.rows.map((r, rIdx) => {
    if (rIdx !== rowIndex) return r
    const next = [...r]
    while (next.length <= colIndex) next.push('')
    next[colIndex] = value
    return next
  })
  return { ...table, rows }
}

export function sortDelimitedTable(
  table: DelimitedTable,
  colIndex: number,
  direction: 'asc' | 'desc',
): DelimitedTable {
  const factor = direction === 'asc' ? 1 : -1
  const rows = [...table.rows].sort((a, b) => {
    const av = a[colIndex] ?? ''
    const bv = b[colIndex] ?? ''
    const an = Number(av)
    const bn = Number(bv)
    if (av !== '' && bv !== '' && Number.isFinite(an) && Number.isFinite(bn)) {
      return (an - bn) * factor
    }
    return av.localeCompare(bv) * factor
  })
  return { ...table, rows }
}

// --- Interactive Jupyter Notebook (.ipynb) Parser & Cell Diff (Zero script execution) ---

export type JupyterCellOutput =
  | { kind: 'stream'; name: 'stdout' | 'stderr'; text: string }
  | { kind: 'text'; text: string }
  | { kind: 'markdown'; text: string }
  | { kind: 'image-png'; base64: string }
  | { kind: 'error'; ename: string; evalue: string; traceback: string }

export interface JupyterCell {
  id: string
  index: number
  cellType: 'markdown' | 'code' | 'raw'
  executionCount: number | null
  source: string
  outputs: JupyterCellOutput[]
}

export interface ParsedJupyterNotebook {
  nbformat: number
  language: string
  cells: JupyterCell[]
}

function joinNotebookText(value: unknown): string {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string').join('')
  return ''
}

function stripScriptHtml(input: string): string {
  return input
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
}

export function parseJupyterNotebook(contents: string): ParsedJupyterNotebook | undefined {
  let raw: Record<string, unknown>
  try {
    const parsed = JSON.parse(contents)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined
    raw = parsed as Record<string, unknown>
  } catch {
    return undefined
  }
  if (typeof raw.nbformat !== 'number' || !Array.isArray(raw.cells)) return undefined
  const meta = (raw.metadata && typeof raw.metadata === 'object' ? raw.metadata : {}) as Record<
    string,
    unknown
  >
  const langInfo = (
    meta.language_info && typeof meta.language_info === 'object' ? meta.language_info : {}
  ) as Record<string, unknown>
  const language = typeof langInfo.name === 'string' ? langInfo.name : 'python'

  const cells: JupyterCell[] = raw.cells.map((entry, index) => {
    const cell = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>
    const cellType =
      cell.cell_type === 'markdown' || cell.cell_type === 'code' || cell.cell_type === 'raw'
        ? cell.cell_type
        : 'raw'
    const rawOutputs = Array.isArray(cell.outputs) ? cell.outputs : []
    const outputs: JupyterCellOutput[] = []
    for (const out of rawOutputs) {
      if (!out || typeof out !== 'object') continue
      const o = out as Record<string, unknown>
      if (o.output_type === 'stream') {
        outputs.push({
          kind: 'stream',
          name: o.name === 'stderr' ? 'stderr' : 'stdout',
          text: joinNotebookText(o.text).slice(0, 16_000),
        })
      } else if (o.output_type === 'error') {
        outputs.push({
          kind: 'error',
          ename: typeof o.ename === 'string' ? o.ename : 'Error',
          evalue: typeof o.evalue === 'string' ? o.evalue : '',
          traceback: joinNotebookText(o.traceback).slice(0, 16_000),
        })
      } else if (o.data && typeof o.data === 'object') {
        const data = o.data as Record<string, unknown>
        if (typeof data['image/png'] === 'string') {
          outputs.push({
            kind: 'image-png',
            base64: data['image/png'].replace(/\s+/g, '').slice(0, 2_000_000),
          })
        } else if (data['text/markdown']) {
          outputs.push({
            kind: 'markdown',
            text: stripScriptHtml(joinNotebookText(data['text/markdown'])).slice(0, 16_000),
          })
        } else if (data['text/plain']) {
          outputs.push({
            kind: 'text',
            text: joinNotebookText(data['text/plain']).slice(0, 16_000),
          })
        }
      }
    }
    return {
      id: typeof cell.id === 'string' && cell.id ? cell.id : `cell-${index}`,
      index,
      cellType,
      executionCount: typeof cell.execution_count === 'number' ? cell.execution_count : null,
      source:
        cellType === 'markdown'
          ? stripScriptHtml(joinNotebookText(cell.source))
          : joinNotebookText(cell.source),
      outputs,
    }
  })

  return { nbformat: raw.nbformat, language, cells }
}

export interface JupyterCellDiff {
  status: 'added' | 'removed' | 'modified' | 'unchanged'
  before?: JupyterCell
  after?: JupyterCell
}

/** Cell-level semantic notebook diff (far cleaner than raw `.ipynb` JSON diffs). */
export function diffJupyterNotebooks(beforeText: string, afterText: string): JupyterCellDiff[] {
  const before = parseJupyterNotebook(beforeText)?.cells ?? []
  const after = parseJupyterNotebook(afterText)?.cells ?? []
  const maxLen = Math.max(before.length, after.length)
  const diffs: JupyterCellDiff[] = []
  for (let i = 0; i < maxLen; i++) {
    const b = before[i]
    const a = after[i]
    if (!b && a) diffs.push({ status: 'added', after: a })
    else if (b && !a) diffs.push({ status: 'removed', before: b })
    else if (b && a) {
      const same = b.cellType === a.cellType && b.source === a.source
      diffs.push({ status: same ? 'unchanged' : 'modified', before: b, after: a })
    }
  }
  return diffs
}
