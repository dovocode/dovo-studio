import { describe, expect, it } from 'vite-plus/test'
import { assessTerminalCopyScope, terminalCopyPreview } from './terminal-copy-guard'

describe('Warn before copying only part of a command log (#100)', () => {
  it('identifies partial copy in advance for 2,500 lines and reveals unique error on line 10 in full saved log', () => {
    const allLines = Array.from({ length: 2500 }, (_, index) => {
      const lineNum = index + 1
      return lineNum === 10
        ? 'ERROR_LINE_10_UNIQUE: missing signing key'
        : `line ${lineNum}: build step output`
    })

    const result = terminalCopyPreview(
      { text: allLines.join('\n'), lines: 2500, truncated: false },
      true,
    )

    expect(result.assessment.kind).toBe('partial-full-available')
    expect(result.assessment.isPartial).toBe(true)
    expect(result.assessment.requiresAdvanceWarning).toBe(true)
    expect(result.assessment.canOpenFullLog).toBe(true)
    expect(result.assessment.copyStartLine).toBe(501)
    expect(result.assessment.copyEndLine).toBe(2500)
    expect(result.assessment.omittedEarlierLines).toBe(500)
    expect(result.assessment.rangeLabel).toBe('Lines 501-2500 of 2500')
    expect(result.assessment.warning).toContain('Lines 1-500')
    expect(result.partialText).not.toContain('ERROR_LINE_10_UNIQUE')

    // Opening the full retained/saved log reveals line 10
    expect(result.fullLogText).not.toBeNull()
    expect(result.fullLogText).toContain('ERROR_LINE_10_UNIQUE: missing signing key')
  })

  it('clearly states when older output was discarded and hides Open full saved log', () => {
    const discarded = assessTerminalCopyScope({
      exportedLines: 2000,
      totalLines: 2500,
      retainedStartLine: 501,
      truncated: true,
      fullSavedLogAvailable: false,
      discardedLines: 500,
    })

    expect(discarded.kind).toBe('partial-discarded')
    expect(discarded.requiresAdvanceWarning).toBe(true)
    expect(discarded.canOpenFullLog).toBe(false)
    expect(discarded.warning).toContain('discarded')
    expect(discarded.warning).toContain('lines 1-500')
  })

  it('does not block copying when the entire command log fits in the retained range', () => {
    const complete = assessTerminalCopyScope({
      exportedLines: 120,
      totalLines: 120,
      retainedStartLine: 1,
      truncated: false,
      fullSavedLogAvailable: true,
    })

    expect(complete.kind).toBe('complete')
    expect(complete.isPartial).toBe(false)
    expect(complete.requiresAdvanceWarning).toBe(false)
    expect(complete.warning).toBeNull()
  })
})
it('does not present a clipped buffer or a legacy export as a complete log', () => {
  const snapshot = { text: 'remaining', lines: 1, truncated: true }
  const clipped = terminalCopyPreview(snapshot, true)
  expect(clipped.fullLogText).toBeNull()
  expect(clipped.assessment.warning).toContain('discarded')
  const legacy = terminalCopyPreview(snapshot, false)
  expect(legacy.fullLogText).toBeNull()
  expect(legacy.assessment.warning).toContain('did not report')
})
