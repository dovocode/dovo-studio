import { parsePatch, type StructuredPatch } from 'diff'
import type { UnifiedDiffHunk } from '@dovo/protocol'
export type DiffRow = {
  text: string
  kind: 'addition' | 'deletion' | 'context' | 'header'
  before?: number
  after?: number
  hunkIndex?: number
}
export function diffRows(patch: string): DiffRow[] {
  try {
    const rows = parsePatch(patch).flatMap(fileDiffRows)
    if (rows.length) return rows
  } catch {
    // Keep malformed/provider-limited patches readable as raw text.
  }
  return patch.split('\n').map((text) => ({ text, kind: 'header' }))
}

export function fileDiffRows(file: StructuredPatch): DiffRow[] {
  const rows: DiffRow[] = []
  for (let index = 0; index < file.hunks.length; index++) {
    const hunk = file.hunks[index]!
    rows.push({
      text: `@@ −${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`,
      kind: 'header',
      hunkIndex: index,
    })
    let before = hunk.oldStart,
      after = hunk.newStart
    for (const line of hunk.lines) {
      const marker = line[0]
      if (marker === '+') rows.push({ text: line.slice(1), kind: 'addition', after: after++ })
      else if (marker === '-')
        rows.push({ text: line.slice(1), kind: 'deletion', before: before++ })
      else if (marker === ' ')
        rows.push({ text: line.slice(1), kind: 'context', before: before++, after: after++ })
      else rows.push({ text: line, kind: 'header' })
    }
  }
  return rows
}

export type ReviewDiffProps = {
  patch: string
  path?: string
  previousPath?: string
  /** Complete file contents preserve lexical state before the first visible hunk. */
  before?: string
  after?: string
  focusedLine?: number
  focusedSide?: 'before' | 'after'
  /** When provided, wrapping is controlled by the containing file toolbar. */
  wrapLines?: boolean
  onLinePress?: (line: number, side: 'additions' | 'deletions') => void
  onDiscardHunk?: (hunk: UnifiedDiffHunk) => void
  annotations?: { line: number; side: 'additions' | 'deletions'; text: string }[]
}
