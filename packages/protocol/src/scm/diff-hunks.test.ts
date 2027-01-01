import { describe, expect, it } from 'vite-plus/test'
import {
  buildUnifiedHunksFromTexts,
  discardUnifiedHunk,
  formatHunkRevisePrompt,
  parseUnifiedHunks,
} from './diff-hunks.js'

describe('diff-hunks', () => {
  it('discards either edit independently across 100 unchanged lines and a shifted offset', () => {
    const gap = Array.from({ length: 100 }, (_, i) => 'line ' + i + '\n').join('')
    const before = 'first\n' + gap + 'last\n'
    const after = 'one\ntwo\n' + gap + 'end\n'
    const hunks = buildUnifiedHunksFromTexts(before, after)
    expect(hunks).toHaveLength(2)
    expect(hunks[0]?.lines).toEqual(['-first', '+one', '+two', ' line 0', ' line 1', ' line 2'])
    expect(hunks[1]?.header).toBe('@@ -99,4 +100,4 @@')
    expect(discardUnifiedHunk(after, hunks[0]!)).toBe('first\n' + gap + 'end\n')
    expect(discardUnifiedHunk(after, hunks[1]!)).toBe('one\ntwo\n' + gap + 'last\n')
  })

  it.each([
    ['end\n', 'end', 1],
    ['end', 'end\n', 1],
    ['a\nend', 'b\nend', 1],
    ['a\r\nend\r\n', 'a\r\nend', 1],
    ['before', 'after', 2],
    ['removed\n', '', 0],
    ['', 'added\n', 0],
  ] as const)(
    'restores the original ending when discarding %j changed to %j',
    (before, after, markers) => {
      const [hunk] = buildUnifiedHunksFromTexts(before, after)
      expect(hunk?.lines.filter((line) => line === '\\ No newline at end of file')).toHaveLength(
        markers,
      )
      expect(discardUnifiedHunk(after, hunk!)).toBe(before)
    },
  )

  it('parses hunks and discards a single hunk while keeping other hunks intact', () => {
    const patch = [
      'diff --git a/demo.ts b/demo.ts',
      '--- a/demo.ts',
      '+++ b/demo.ts',
      '@@ -1,4 +1,4 @@',
      '-line 1',
      '+line 1 edited',
      ' line 2',
      ' line 3',
      ' line 4',
      '@@ -7,4 +7,4 @@',
      ' line 7',
      ' line 8',
      ' line 9',
      '-line 10',
      '+line 10 edited',
    ].join('\n')
    const after = [
      'line 1 edited',
      'line 2',
      'line 3',
      'line 4',
      'line 5',
      'line 6',
      'line 7',
      'line 8',
      'line 9',
      'line 10 edited',
      '',
    ].join('\n')

    const hunks = parseUnifiedHunks(patch)
    expect(hunks).toHaveLength(2)

    const keepSecond = discardUnifiedHunk(after, hunks[0]!)
    expect(keepSecond).toBe(
      [
        'line 1',
        'line 2',
        'line 3',
        'line 4',
        'line 5',
        'line 6',
        'line 7',
        'line 8',
        'line 9',
        'line 10 edited',
        '',
      ].join('\n'),
    )

    const revertedBoth = discardUnifiedHunk(keepSecond!, hunks[1]!)
    expect(revertedBoth).toBe(
      [
        'line 1',
        'line 2',
        'line 3',
        'line 4',
        'line 5',
        'line 6',
        'line 7',
        'line 8',
        'line 9',
        'line 10',
        '',
      ].join('\n'),
    )
  })

  it('handles added and deleted lines that shift line counts', () => {
    const patch = [
      '--- a/file.ts',
      '+++ b/file.ts',
      '@@ -2,3 +2,4 @@',
      ' keep',
      '-old',
      '+new-1',
      '+new-2',
      ' tail',
    ].join('\n')
    const after = ['head', 'keep', 'new-1', 'new-2', 'tail', ''].join('\n')
    const [hunk] = parseUnifiedHunks(patch)
    expect(discardUnifiedHunk(after, hunk!)).toBe(['head', 'keep', 'old', 'tail', ''].join('\n'))
  })

  it('rejects discarding a stale hunk that no longer matches current file contents', () => {
    const patch = ['--- a/x.ts', '+++ b/x.ts', '@@ -1,3 +1,3 @@', ' a', '-b', '+B', ' c'].join('\n')
    const [hunk] = parseUnifiedHunks(patch)
    expect(discardUnifiedHunk('a\nDIFFERENT\nc\n', hunk!)).toBeNull()
  })

  it('formats a concise revise prompt for a hunk', () => {
    const patch = [
      '--- a/app.ts',
      '+++ b/app.ts',
      '@@ -1,2 +1,3 @@',
      ' one',
      '-two',
      '+TWO',
      '+three',
    ].join('\n')
    const [hunk] = parseUnifiedHunks(patch)
    expect(formatHunkRevisePrompt('src/app.ts', hunk!)).toContain('src/app.ts')
    expect(formatHunkRevisePrompt('src/app.ts', hunk!)).toContain('@@ -1,2 +1,3 @@')
  })
})
