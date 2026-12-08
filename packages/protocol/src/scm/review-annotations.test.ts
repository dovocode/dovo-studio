import { describe, expect, it } from 'vite-plus/test'
import {
  computeAiAttributionSummary,
  computeNextLineAttributions,
  formatBatchedReviewAnnotations,
  remapReviewAnnotations,
} from './review-annotations.js'

describe('AI vs Human line attribution & batched review annotations', () => {
  it('tracks AI lines across shifts and flips human-edited lines back to human', () => {
    const initial = 'line1\nline2\nline3'
    const afterAi = 'line1\nai_line_a\nai_line_b\nline2\nline3'
    const spansAfterAi = computeNextLineAttributions(initial, afterAi, [], {
      author: 'ai',
      taskId: 'task-1',
      model: 'claude-sonnet',
    })
    expect(spansAfterAi).toHaveLength(1)
    expect(spansAfterAi[0]).toMatchObject({ startLine: 2, endLine: 3, author: 'ai' })

    // Human inserts a header line and edits ai_line_a
    const afterHuman = 'human_header\nline1\nhuman_edited_a\nai_line_b\nline2\nline3'
    const spansAfterHuman = computeNextLineAttributions(afterAi, afterHuman, spansAfterAi, {
      author: 'human',
    })
    const aiSpan = spansAfterHuman.find((s) => s.author === 'ai')
    expect(aiSpan).toMatchObject({ startLine: 4, endLine: 4, author: 'ai' })
    const summary = computeAiAttributionSummary(spansAfterHuman, 6)
    expect(summary.aiLines).toBe(1)
    expect(summary.humanLines).toBe(2)
  })

  it('follows shifted lines for batched diff & Markdown annotations and marks deleted lines stale', () => {
    const oldDoc = '# Plan\nIntro\nDetail A\nDetail B\nFooter'
    const newDoc = '# Plan\nAdded subtitle\nIntro\nDetail A\nModified B\nFooter'
    const remapped = remapReviewAnnotations(
      [
        {
          id: 'a1',
          targetKind: 'markdown',
          path: 'docs/plan.md',
          baseRevision: 'rev1',
          startLine: 3,
          endLine: 3,
          anchorText: 'Detail A',
          note: 'Clarify edge case',
          status: 'draft',
          createdAt: '2026-12-07T10:00:00.000Z',
        },
        {
          id: 'a2',
          targetKind: 'diff',
          path: 'docs/plan.md',
          baseRevision: 'rev1',
          startLine: 4,
          endLine: 4,
          anchorText: 'Detail B',
          note: 'Fix typo',
          status: 'draft',
          createdAt: '2026-12-07T10:00:00.000Z',
        },
      ],
      oldDoc,
      newDoc,
    )
    expect(remapped[0]).toMatchObject({ startLine: 4, endLine: 4, status: 'draft' })
    expect(remapped[1]!.status).toBe('stale')

    const batch = formatBatchedReviewAnnotations(remapped)
    expect(batch).toContain('docs/plan.md:L4')
    expect(batch).toContain('Clarify edge case')
    expect(batch).toContain('line shifted/modified')
  })
})
