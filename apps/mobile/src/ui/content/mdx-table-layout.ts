export type MdxTableLayoutMode = 'fit' | 'stack' | 'scroll'

export interface MdxTableLayout {
  readonly mode: MdxTableLayoutMode
  readonly columnWidths: readonly number[]
  readonly totalWidth: number
}

const MARKDOWN_LINK_RE = /\[([^\]]+)\]\([^)]+\)/g
const INLINE_CODE_RE = /`([^`]+)`/g
const BOLD_RE = /\*\*([^*]+)\*\*/g
const STRIKE_RE = /~~([^~]+)~~/g

/** Returns the approximate visible label length after stripping inline Markdown syntax. */
export function visibleTableCellLength(raw: string): number {
  const plain = raw
    .replace(MARKDOWN_LINK_RE, '$1')
    .replace(INLINE_CODE_RE, '$1')
    .replace(BOLD_RE, '$1')
    .replace(STRIKE_RE, '$1')
    .trim()
  return plain.length
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

/**
 * Clamps a measured table container width to the available viewport width so an
 * unbounded horizontal table child cannot inflate `containerWidth`, flip the layout
 * back to `fit`, and disable horizontal scrolling.
 */
export function clampMdxTableContainerWidth(measured: number, windowWidth: number): number {
  const maxWidth = Math.max(220, Math.round(windowWidth))
  return clamp(Math.round(measured), 220, maxWidth)
}

/**
 * Computes a mobile-native layout decision for an MDX table:
 * - `fit`: all columns fit comfortably inside `containerWidth`, sharing spare width proportionally.
 * - `stack`: too wide to fit, contains prose-length cells (>28 visible chars), and has <= 12 rows;
 *   renders each row as a grouped vertical record (column 0 title, remaining columns as label/value).
 * - `scroll`: wide numeric/compact or large (>12 rows) table; renders with shared fixed column widths
 *   across header and every row so columns stay strictly aligned while scrolling horizontally.
 */
export function computeMdxTableLayout(input: {
  readonly headers: readonly string[]
  readonly rows: readonly (readonly string[])[]
  readonly containerWidth: number
  readonly fontScale?: number
}): MdxTableLayout {
  const fontScale = Math.max(0.85, input.fontScale ?? 1)
  const containerWidth = Math.max(220, Math.round(input.containerWidth))
  const colCount = Math.max(
    input.headers.length,
    input.rows.reduce((max, row) => Math.max(max, row.length), 0),
  )

  if (colCount === 0) {
    return { mode: 'fit', columnWidths: [], totalWidth: containerWidth }
  }

  const maxCharsPerCol = new Array<number>(colCount).fill(0)
  let maxCellChars = 0

  for (let c = 0; c < colCount; c++) {
    const headerLen = visibleTableCellLength(input.headers[c] ?? '')
    maxCharsPerCol[c] = Math.max(maxCharsPerCol[c]!, headerLen)
  }

  for (const row of input.rows) {
    for (let c = 0; c < colCount; c++) {
      const len = visibleTableCellLength(row[c] ?? '')
      if (len > maxCellChars) maxCellChars = len
      if (len > maxCharsPerCol[c]!) maxCharsPerCol[c] = len
    }
  }

  const rawWidths = maxCharsPerCol.map((chars) =>
    Math.round(clamp(chars * 8.2 + 28, 76, 224) * fontScale),
  )
  const rawTotal = rawWidths.reduce((sum, w) => sum + w, 0)

  if (rawTotal <= containerWidth) {
    const spare = containerWidth - rawTotal
    const distributed = rawWidths.map((w, idx) => {
      if (idx === rawWidths.length - 1) {
        const used = rawWidths
          .slice(0, -1)
          .reduce((acc, width) => acc + width + Math.floor((spare * width) / rawTotal), 0)
        return Math.max(w, containerWidth - used)
      }
      return w + Math.floor((spare * w) / rawTotal)
    })
    return {
      mode: 'fit',
      columnWidths: distributed,
      totalWidth: distributed.reduce((sum, w) => sum + w, 0),
    }
  }

  const hasProseCells = maxCellChars > 28
  if (hasProseCells && input.rows.length > 0 && input.rows.length <= 12) {
    return {
      mode: 'stack',
      columnWidths: rawWidths,
      totalWidth: containerWidth,
    }
  }

  return {
    mode: 'scroll',
    columnWidths: rawWidths,
    totalWidth: rawTotal,
  }
}
