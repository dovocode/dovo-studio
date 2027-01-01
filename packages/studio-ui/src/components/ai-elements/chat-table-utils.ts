import { isValidElement, type ReactNode } from 'react'

/** Extract raw text recursively from React code children. */
export function extractCodeNodeText(children: ReactNode): string {
  if (typeof children === 'string') return children
  if (typeof children === 'number') return String(children)
  if (Array.isArray(children)) return children.map(extractCodeNodeText).join('')
  if (isValidElement<{ children?: ReactNode }>(children)) {
    return extractCodeNodeText(children.props.children)
  }
  return ''
}

/** Extract a clean display language name from fenced code element props (e.g. `language-ts` -> `ts`). */
export function extractCodeLanguage(children: ReactNode): string | undefined {
  if (Array.isArray(children)) {
    for (const child of children) {
      const found = extractCodeLanguage(child)
      if (found) return found
    }
    return undefined
  }
  if (!isValidElement<Record<string, unknown>>(children)) return undefined
  const props = children.props
  const dataLang = props['data-language'] ?? props['data-lang']
  if (typeof dataLang === 'string' && dataLang.trim()) {
    return dataLang.trim().toLowerCase()
  }
  if (typeof props.className === 'string') {
    const match = props.className.match(/\blanguage-([a-zA-Z0-9_+#.-]+)/)
    if (match?.[1]) return match[1].toLowerCase()
  }
  if (props.children !== undefined) {
    return extractCodeLanguage(props.children as ReactNode)
  }
  return undefined
}

export type TableMatrix = {
  headers: string[]
  rows: string[][]
}

/** Extract headers and body cells from a rendered HTML table element. */
export function extractHtmlTableMatrix(table: HTMLTableElement): TableMatrix {
  const headerRows = Array.from(table.querySelectorAll('thead tr'))
  const bodyRows = Array.from(table.querySelectorAll('tbody tr'))
  const allRows =
    headerRows.length || bodyRows.length ? [] : Array.from(table.querySelectorAll('tr'))
  const cleanCell = (cell: Element) => (cell.textContent ?? '').replace(/\s+/g, ' ').trim()

  const firstHeaderRow = headerRows[0] ?? allRows[0]
  const headers = firstHeaderRow
    ? Array.from(firstHeaderRow.querySelectorAll('th, td')).map(cleanCell)
    : []
  const dataTrs = bodyRows.length ? bodyRows : headerRows.length ? [] : allRows.slice(1)
  const rows = dataTrs.map((tr) => Array.from(tr.querySelectorAll('td, th')).map(cleanCell))
  return { headers, rows }
}

/** Serialize a table matrix to GitHub-flavored Markdown. */
export function formatTableAsMarkdown({ headers, rows }: TableMatrix): string {
  const colCount = Math.max(headers.length, ...rows.map((r) => r.length), 0)
  if (colCount === 0) return ''
  const escapeCell = (value: string) => value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')
  const pad = (cells: string[]) =>
    Array.from({ length: colCount }, (_, i) => escapeCell(cells[i] ?? ''))
  const headerRow = headers.length ? pad(headers) : Array.from({ length: colCount }, () => '')
  const lines = [
    `| ${headerRow.join(' | ')} |`,
    `| ${Array.from({ length: colCount }, () => '---').join(' | ')} |`,
    ...rows.map((row) => `| ${pad(row).join(' | ')} |`),
  ]
  return `${lines.join('\n')}\n`
}

/** Serialize a table matrix to RFC 4180 CSV. */
export function formatTableAsCsv({ headers, rows }: TableMatrix): string {
  const escapeCsv = (value: string) => {
    if (/[",\r\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`
    return value
  }
  const all = headers.length ? [headers, ...rows] : rows
  if (!all.length) return ''
  return `${all.map((row) => row.map(escapeCsv).join(',')).join('\n')}\n`
}

/** Numeric-aware cell comparator for client-side table column sorting. */
export function compareTableCellValues(a: string, b: string): number {
  const cleanNum = (s: string) => {
    const stripped = s.trim().replace(/[$,%_\s,]/g, '')
    if (!stripped || !/^[+-]?\d+(\.\d+)?$/.test(stripped)) return null
    const parsed = Number(stripped)
    return Number.isFinite(parsed) ? parsed : null
  }
  const numA = cleanNum(a)
  const numB = cleanNum(b)
  if (numA !== null && numB !== null) return numA - numB
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
}
