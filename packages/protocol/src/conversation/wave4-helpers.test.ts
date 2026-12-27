import { describe, expect, it } from 'vite-plus/test'
import {
  detectMergeConflictFiles,
  diffArtifactRevisions,
  extractSymbolMentions,
  searchThreadMessages,
  selectiveCompactApplyRequestSchema,
  artifactAnnotationsRequestSchema,
} from './wave4-helpers'
import { Schema } from 'effect'

describe('Wave 4 protocol helpers (#84, #86, #89, #90, #92)', () => {
  it('#84 searches thread messages case-insensitively with bounded snippets', () => {
    const hits = searchThreadMessages(
      [
        { id: 'm1', role: 'user', text: 'Please fix the OAuth callback timeout.' },
        { id: 'm2', role: 'assistant', text: 'Updated polling retry logic.' },
      ],
      'oauth',
    )
    expect(hits).toHaveLength(1)
    expect(hits[0]?.messageId).toBe('m1')
    expect(hits[0]?.snippet).toContain('OAuth')
  })

  it('#84 matches diacritic-insensitive and multi-word queries consistently with web search', () => {
    const messages = [
      { id: 'm1', role: 'assistant', text: 'Café is open for everyone.' },
      { id: 'm2', role: 'assistant', text: 'Closed for renovation.' },
    ]
    const diacriticHits = searchThreadMessages(messages, 'cafe')
    expect(diacriticHits).toHaveLength(1)
    expect(diacriticHits[0]).toMatchObject({ messageId: 'm1', matchIndex: 0 })
    expect(diacriticHits[0]?.snippet).toContain('Café')

    const multiWordHits = searchThreadMessages(messages, 'open cafe')
    expect(multiWordHits).toHaveLength(1)
    expect(multiWordHits[0]?.messageId).toBe('m1')
    expect(multiWordHits[0]?.snippet).toContain('Café is open')
  })

  it('#86 extracts unique @symbol: mentions from composer drafts', () => {
    expect(
      extractSymbolMentions(
        'Inspect @symbol:src/app.ts#render and @symbol:MyClass plus @symbol:MyClass',
      ),
    ).toEqual(['src/app.ts#render', 'MyClass'])
  })

  it('#89 detects unresolved Git merge conflict markers in changed files', () => {
    expect(
      detectMergeConflictFiles([
        { path: 'clean.ts', after: 'export const ok = true\n' },
        {
          path: 'conflicted.ts',
          after: '<<<<<<< HEAD\nconst a = 1\n=======\nconst a = 2\n>>>>>>> main\n',
        },
      ]),
    ).toEqual(['conflicted.ts'])
  })

  it('#90 diffs two artifact revisions accurately with added/removed counts', () => {
    const diff = diffArtifactRevisions('line1\nold\nline3', 'line1\nnew\nline3\nextra')
    expect(diff.added).toBe(2)
    expect(diff.removed).toBe(1)
    expect(diff.lines.some((l) => l.kind === 'remove' && l.line === 'old')).toBe(true)
    expect(diff.lines.some((l) => l.kind === 'add' && l.line === 'new')).toBe(true)
  })

  it('#92 validates selective compaction and artifact annotation payloads strictly', () => {
    expect(
      Schema.decodeUnknownResult(selectiveCompactApplyRequestSchema)({
        taskId: 't1',
        direction: 'up_to_here',
        anchorMessageId: 'm1',
      })._tag,
    ).toBe('Success')
    expect(
      Schema.decodeUnknownResult(selectiveCompactApplyRequestSchema)({
        taskId: '',
        direction: 'invalid',
      })._tag,
    ).toBe('Failure')
    expect(
      Schema.decodeUnknownResult(artifactAnnotationsRequestSchema)({
        action: 'add',
        artifactId: 'art-1',
        comment: 'Looks good',
      })._tag,
    ).toBe('Success')
  })
})
