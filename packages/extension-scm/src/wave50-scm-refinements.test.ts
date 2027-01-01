import { describe, expect, it } from 'vite-plus/test'
import { matchesPull, type PullSummary } from '@dovo/protocol'
import { extractAuthorFilterToken, toggleAuthorFilter } from './pulls/list/view'
import { formatPullSummaryLine } from './pulls/detail/detail'
import { filterPipelineLogLines, findPipelineLogErrorLines } from './work/pipeline-detail'
import { findNextUnresolvedCommentFile } from './pulls/detail/changes'

const samplePull = {
  number: 142,
  title: 'Refine diff review progress bar',
  author: 'dominic',
  head: 'feat/diff-progress',
  base: 'main',
  state: 'open',
  draft: false,
  repositoryId: 'repo-1',
  repositoryName: 'dovo-studio',
  labels: ['ui', 'polish'],
  url: 'https://github.com/dovo/studio/pull/142',
} as unknown as PullSummary

describe('Wave 50 SCM refinements (#37-#40)', () => {
  it('supports author:@handle, label:, branch:, and repo: structured tokens in matchesPull (#37)', () => {
    expect(matchesPull(samplePull, 'dovo-studio', 'author:@dominic')).toBe(true)
    expect(matchesPull(samplePull, 'dovo-studio', 'author:alice')).toBe(false)
    expect(matchesPull(samplePull, 'dovo-studio', 'label:polish branch:diff-progress')).toBe(true)
    expect(matchesPull(samplePull, 'dovo-studio', 'repo:dovo-studio #142')).toBe(true)
    expect(matchesPull(samplePull, 'dovo-studio', 'author:@dominic progress')).toBe(true)
  })

  it('extracts and reversibly toggles author:@handle filter tokens (#37)', () => {
    expect(extractAuthorFilterToken('author:@dominic bugfix')).toBe('dominic')
    expect(toggleAuthorFilter('bugfix', 'dominic')).toBe('bugfix author:@dominic')
    expect(toggleAuthorFilter('bugfix author:@dominic', 'dominic')).toBe('bugfix')
    expect(toggleAuthorFilter('author:@alice bugfix', 'dominic')).toBe('bugfix author:@dominic')
  })

  it('formats single-line PR summary copies (#38)', () => {
    expect(
      formatPullSummaryLine(
        {
          number: 142,
          title: 'Refine diff review',
          head: 'feat/diff',
          base: 'main',
          url: 'https://github.com/dovo/studio/pull/142',
        },
        'Checks passed',
      ),
    ).toBe(
      '#142 Refine diff review · feat/diff -> main · Checks passed · https://github.com/dovo/studio/pull/142',
    )
  })

  it('detects pipeline error lines and filters log output with 1-based line numbers (#39)', () => {
    const logs = [
      'Installing dependencies...',
      'Running unit tests...',
      'FAIL packages/ui/button.test.ts',
      'AssertionError: expected true to be false',
      'Done.',
    ].join('\n')
    expect(findPipelineLogErrorLines(logs)).toEqual([2, 3])
    expect(filterPipelineLogLines(logs, 'button')).toEqual([
      { lineNumber: 3, text: 'FAIL packages/ui/button.test.ts', isError: true },
    ])
  })

  it('jumps to the next file with unresolved comments and wraps around (#40)', () => {
    const files = [{ path: 'a.ts' }, { path: 'b.ts' }, { path: 'c.ts' }]
    const comments = new Map([
      ['a.ts', [{ resolved: false }]],
      ['b.ts', [{ resolved: true }]],
      ['c.ts', [{ resolved: false }, { resolved: false }]],
    ])
    expect(findNextUnresolvedCommentFile(files, comments, 'a.ts')).toEqual({
      path: 'c.ts',
      unresolvedCount: 3,
    })
    expect(findNextUnresolvedCommentFile(files, comments, 'c.ts')).toEqual({
      path: 'a.ts',
      unresolvedCount: 3,
    })
    expect(
      findNextUnresolvedCommentFile(files, new Map([['b.ts', [{ resolved: true }]]]), 'a.ts'),
    ).toBeNull()
  })
})
