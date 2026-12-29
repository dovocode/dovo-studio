export type TerminalBufferExportMeta = {
  /** Number of lines included in this partial/retained export payload. */
  readonly exportedLines: number
  /** Total lines produced by the terminal command when known. */
  readonly totalLines?: number
  /** 1-based line number of the first line retained in this export. */
  readonly retainedStartLine?: number
  /** True when the exported text does not include the full output from line 1. */
  readonly truncated: boolean
  /** True when a complete saved command log can be opened/fetched from line 1. */
  readonly fullSavedLogAvailable?: boolean
  /** Number of earlier lines permanently discarded from the ring buffer (if any). */
  readonly discardedLines?: number
}

export type TerminalCopyScopeAssessment = {
  readonly kind: 'complete' | 'partial-full-available' | 'partial-discarded'
  readonly isPartial: boolean
  readonly requiresAdvanceWarning: boolean
  readonly canOpenFullLog: boolean
  readonly copyStartLine: number
  readonly copyEndLine: number
  readonly totalLines: number
  readonly omittedEarlierLines: number
  readonly rangeLabel: string
  readonly warning: string | null
}

/**
 * Evaluates a terminal buffer export BEFORE copying to clipboard (#100).
 * Identifies partial copies in advance, clearly indicates the retained line range,
 * offers opening the full saved log when available, and explicitly states when
 * older output was discarded.
 */
export function assessTerminalCopyScope(
  meta: TerminalBufferExportMeta,
): TerminalCopyScopeAssessment {
  const exportedLines = Math.max(0, meta.exportedLines)
  const totalLines = Math.max(
    exportedLines,
    meta.totalLines ??
      (meta.retainedStartLine !== undefined
        ? meta.retainedStartLine - 1 + exportedLines
        : exportedLines + (meta.discardedLines ?? 0)),
  )
  const omittedEarlierLines =
    meta.retainedStartLine !== undefined
      ? Math.max(0, meta.retainedStartLine - 1)
      : Math.max(meta.discardedLines ?? 0, totalLines - exportedLines)
  const isPartial = meta.truncated || omittedEarlierLines > 0
  const copyStartLine = exportedLines > 0 ? omittedEarlierLines + 1 : 0
  const copyEndLine = exportedLines > 0 ? copyStartLine + exportedLines - 1 : 0

  if (!isPartial) {
    return {
      kind: 'complete',
      isPartial: false,
      requiresAdvanceWarning: false,
      canOpenFullLog: false,
      copyStartLine,
      copyEndLine,
      totalLines,
      omittedEarlierLines: 0,
      rangeLabel:
        exportedLines > 0
          ? `Lines 1-${copyEndLine} (all ${exportedLines} lines)`
          : 'No output lines',
      warning: null,
    }
  }

  const knownEarlierCount = omittedEarlierLines > 0
  const canOpenFullLog = meta.fullSavedLogAvailable === true
  const rangeLabel = knownEarlierCount
    ? `Lines ${copyStartLine}-${copyEndLine} of ${totalLines}`
    : `Latest ${exportedLines} lines (earlier lines omitted)`

  if (canOpenFullLog) {
    const omittedText = knownEarlierCount
      ? `Lines 1-${omittedEarlierLines} are not included.`
      : 'Earlier lines are not included.'
    return {
      kind: 'partial-full-available',
      isPartial: true,
      requiresAdvanceWarning: true,
      canOpenFullLog: true,
      copyStartLine,
      copyEndLine,
      totalLines,
      omittedEarlierLines,
      rangeLabel,
      warning: `Partial copy only (${rangeLabel}). ${omittedText} Open the full saved log to view or copy from line 1.`,
    }
  }

  const discardedText =
    meta.fullSavedLogAvailable === undefined
      ? 'This computer did not report whether earlier output was saved.'
      : knownEarlierCount
        ? `Older output (lines 1-${omittedEarlierLines}) was discarded from the terminal buffer.`
        : 'Older output before the retained scrollback window was discarded.'

  return {
    kind: 'partial-discarded',
    isPartial: true,
    requiresAdvanceWarning: true,
    canOpenFullLog: false,
    copyStartLine,
    copyEndLine,
    totalLines,
    omittedEarlierLines,
    rangeLabel,
    warning: `Partial copy only (${rangeLabel}). ${discardedText}`,
  }
}

/** Display and copy the same snapshot even if the shell keeps writing while the sheet is open. */
export function terminalCopyPreview(
  snapshot: Pick<import('@dovo/protocol').TerminalBufferExport, 'lines' | 'text' | 'truncated'>,
  rangeSupported: boolean,
) {
  const { text, lines, truncated } = snapshot
  const exportedLines = Math.min(lines, 2000)
  const partial = lines > exportedLines
  const available = rangeSupported && !truncated && partial
  const assessment = assessTerminalCopyScope({
    exportedLines,
    truncated: truncated || partial,
    totalLines: truncated ? undefined : lines,
    fullSavedLogAvailable: rangeSupported ? available : undefined,
  })
  return {
    assessment,
    partialText: partial
      ? text
          .split(/\r\n|\r|\n/)
          .slice(-exportedLines)
          .join('\n')
      : text,
    fullLogText: available ? text : null,
  }
}
