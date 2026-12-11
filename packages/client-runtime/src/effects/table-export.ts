export interface ParsedTableData {
  headers: string[]
  rows: string[][]
}

/** Parse a GitHub-flavored Markdown table into structured headers and rows. */
export function parseMarkdownTable(markdown: string): ParsedTableData | null {
  const lines = markdown
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.includes('|'))
  if (lines.length < 2) return null

  const splitRow = (line: string) =>
    line
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split('|')
      .map((cell) => cell.trim())

  const headers = splitRow(lines[0]!)
  const separator = splitRow(lines[1]!)
  if (!separator.every((cell) => /^:?-{2,}:?$/.test(cell))) return null

  const rows = lines.slice(2).map((line) => {
    const cells = splitRow(line)
    while (cells.length < headers.length) cells.push('')
    return cells.slice(0, headers.length)
  })
  return { headers, rows }
}

/** Export table data as cleanly padded aligned plain text for terminals, Slack, or email. */
export function exportTableAsAlignedText(table: ParsedTableData): string {
  const allRows = [table.headers, ...table.rows]
  const widths = table.headers.map((_, colIdx) =>
    Math.max(3, ...allRows.map((row) => (row[colIdx] ?? '').length)),
  )
  const formatLine = (row: string[]) =>
    row.map((cell, idx) => (cell ?? '').padEnd(widths[idx] ?? 3, ' ')).join('  |  ')
  const rule = widths.map((w) => '-'.repeat(w)).join('--+--')
  return [formatLine(table.headers), rule, ...table.rows.map(formatLine)].join('\n')
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** Export table data as a crisp self-contained SVG image string (convertible to PNG via canvas in browser). */
export function exportTableAsSvg(table: ParsedTableData): string {
  const padX = 14
  const rowH = 30
  const allRows = [table.headers, ...table.rows]
  const colWidths = table.headers.map((_, colIdx) => {
    const maxChars = Math.max(6, ...allRows.map((row) => (row[colIdx] ?? '').length))
    return Math.min(280, maxChars * 8 + padX * 2)
  })
  const width = colWidths.reduce((sum, w) => sum + w, 0) + 2
  const height = allRows.length * rowH + 2
  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<rect x="0" y="0" width="${width}" height="${height}" rx="6" fill="#0f172a" stroke="#334155"/>`,
  ]
  allRows.forEach((row, rIdx) => {
    const y = 1 + rIdx * rowH
    if (rIdx === 0) {
      parts.push(`<rect x="1" y="${y}" width="${width - 2}" height="${rowH}" fill="#1e293b"/>`)
    } else if (rIdx % 2 === 0) {
      parts.push(`<rect x="1" y="${y}" width="${width - 2}" height="${rowH}" fill="#131c31"/>`)
    }
    let x = 1
    row.forEach((cell, cIdx) => {
      const colW = colWidths[cIdx] ?? 100
      const weight = rIdx === 0 ? '600' : '400'
      const fill = rIdx === 0 ? '#f8fafc' : '#cbd5e1'
      parts.push(
        `<text x="${x + padX}" y="${y + 20}" font-family="ui-monospace, SFMono-Regular, monospace" font-size="12" font-weight="${weight}" fill="${fill}">${escapeXml(cell)}</text>`,
      )
      x += colW
    })
  })
  parts.push('</svg>')
  return parts.join('')
}
