import { applyPatch, diffLines } from 'diff'
import { expect, it } from 'vite-plus/test'
import {
  AUTO_HIGHLIGHT_DIFF_LIMIT,
  canAutoHighlightPreview,
  canCacheFilePreview,
  checkpointFiles,
  countLineChanges,
  createMemoryFilePreviewCache,
  createTrimmedUnifiedPatch,
  filePreviewLabel,
  filePreviewMaxSideSize,
  undoBackupTurn,
} from './file-previews'
import { decode } from '../../shared/schema'
import { fileSchema, type TaskTurn } from '../../workspace'

it('auto-highlights text previews up to 2 MB per side and keeps larger files compact', () => {
  const underLimit = {
    path: 'large.ts',
    before: '',
    after: '',
    viewed: false,
    preview: {
      kind: 'large' as const,
      before: { hash: 'a', size: 180 * 1024, mode: '100644' },
      after: { hash: 'b', size: AUTO_HIGHLIGHT_DIFF_LIMIT, mode: '100644' },
    },
  }
  const overLimit = {
    ...underLimit,
    preview: {
      kind: 'large' as const,
      before: { hash: 'a', size: 180 * 1024, mode: '100644' },
      after: { hash: 'b', size: AUTO_HIGHLIGHT_DIFF_LIMIT + 1, mode: '100644' },
    },
  }
  expect(filePreviewMaxSideSize(underLimit.preview)).toBe(AUTO_HIGHLIGHT_DIFF_LIMIT)
  expect(canAutoHighlightPreview(underLimit.preview)).toBe(true)
  expect(filePreviewLabel(underLimit)).toBe('Diff loads when opened')
  expect(canAutoHighlightPreview(overLimit.preview)).toBe(false)
  expect(filePreviewLabel(overLimit)).toBe('Large file · compact preview')
  expect(
    canAutoHighlightPreview({ kind: 'binary', after: { hash: 'a', size: 10, mode: '100644' } }),
  ).toBe(false)
  expect(
    canAutoHighlightPreview({ kind: 'image', after: { hash: 'a', size: 10, mode: '100644' } }),
  ).toBe(false)
})

it('keeps older binary paths selectable without duplicating files or treating them as text', () => {
  const text = { path: 'code.ts', before: 'a', after: 'b', viewed: false }
  const files = checkpointFiles({ files: [text], omitted: ['icon.png', 'code.ts'] })
  expect(files).toHaveLength(2)
  expect(files[0]).toBe(text)
  expect(files[1]).toMatchObject({ path: 'icon.png', preview: { kind: 'deferred' } })
  expect(filePreviewLabel(files[1])).toBe('Preview loads when opened')
})
it('preserves saved metadata when changed files pass through the protocol', () => {
  const file = {
    path: 'icon.png',
    before: '',
    after: '',
    viewed: false,
    preview: { kind: 'image', after: { size: 123, hash: 'blob', mode: '100644' } },
  }
  expect(decode(fileSchema, file)).toEqual(file)
})

it('prioritizes durable pending undo recovery over newer completed turns', () => {
  const turn: TaskTurn = {
    id: 'pending',
    assistantId: 'reply',
    agentId: 'agent',
    provider: 'codex',
    model: '',
    status: 'completed',
    startedAt: 'now',
    checkpoint: {
      before: 'before',
      after: 'after',
      files: [{ path: 'hello.txt', before: 'a', after: 'b', viewed: false }],
      omitted: [],
      restorePending: true,
      undone: { at: 'now', backup: 'backup' },
    },
  }
  const newer: TaskTurn = {
    ...turn,
    id: 'newer',
    checkpoint: { ...turn.checkpoint!, restorePending: undefined, undone: undefined },
  }
  expect(undoBackupTurn([turn, newer])?.id).toBe('pending')
  const shared: TaskTurn = {
    ...newer,
    id: 'shared',
    checkpoint: { ...newer.checkpoint!, sharedCheckout: true },
  }
  expect(undoBackupTurn([newer, shared])).toBeUndefined()
  expect(undoBackupTurn([turn, newer, shared])?.id).toBe('pending')
  expect(undoBackupTurn([shared, newer])).toBeUndefined()
  expect(
    undoBackupTurn([
      { ...turn, checkpoint: { ...turn.checkpoint!, restorePending: undefined } },
      newer,
    ])?.id,
  ).toBe('pending')
})

it('counts line changes accurately across edge cases and large files', () => {
  const large = Array.from({ length: 600 }, (_, i) => `export const line_${i} = ${i};\n`).join('')
  const largeEdited = large.replace(
    'export const line_300 = 300;\n',
    'export const line_300 = 999;\nexport const extra = 1;\n',
  )
  const pairs: [string, string][] = [
    ['', ''],
    ['same\n', 'same\n'],
    ['', 'one\ntwo\n'],
    ['', 'one\ntwo'],
    ['one\ntwo\n', ''],
    ['a\nb\nc\n', 'a\nc\n'],
    ['b\nc\n', 'c\n'],
    ['xb\nc\n', 'b\nc\n'],
    ['a\nb\n', 'a\nb'],
    ['a\nb', 'a\nb\nc'],
    ['a\r\nb\r\n', 'a\r\nc\r\n'],
    [large, largeEdited],
  ]
  for (const [before, after] of pairs) {
    const expected = diffLines(before, after).reduce(
      (sum, part) => ({
        additions: sum.additions + (part.added ? part.count : 0),
        deletions: sum.deletions + (part.removed ? part.count : 0),
      }),
      { additions: 0, deletions: 0 },
    )
    expect(countLineChanges(before, after)).toEqual(expected)
  }
})

it('produces exact applyable unified patches when trimming large shared prefixes and suffixes', () => {
  const baseLines = Array.from({ length: 300 }, (_, i) => `const value_${i} = ${i};`)
  const before = `${baseLines.join('\n')}\n`
  const afterLines = [...baseLines]
  afterLines[150] = 'const value_150 = 999;'
  afterLines.splice(151, 0, 'const inserted = true;')
  const after = `${afterLines.join('\n')}\n`
  const patch = createTrimmedUnifiedPatch('src/example.ts', before, after)
  expect(patch).toContain('@@ -147,9 +147,10 @@')
  expect(applyPatch(before, patch)).toBe(after)

  const noTrailingBefore = baseLines.join('\n')
  const noTrailingAfter = afterLines.join('\n')
  const noTrailingPatch = createTrimmedUnifiedPatch(
    'src/example.ts',
    noTrailingBefore,
    noTrailingAfter,
  )
  expect(applyPatch(noTrailingBefore, noTrailingPatch)).toBe(noTrailingAfter)
})

it('bounds in-memory file preview cache entries and skips truncated full-diff fallbacks', () => {
  const cache = createMemoryFilePreviewCache(2, 4096, 2048)
  const a = { before: { kind: 'text' as const, size: 10, text: 'a', truncated: false } }
  const b = { before: { kind: 'text' as const, size: 10, text: 'b', truncated: false } }
  const c = { before: { kind: 'text' as const, size: 10, text: 'c', truncated: false } }
  cache.set('a', a)
  cache.set('b', b)
  expect(cache.get('a')).toBe(a)
  cache.set('c', c)
  expect(cache.get('b')).toBeUndefined()
  expect(cache.get('a')).toBe(a)
  expect(cache.get('c')).toBe(c)

  const truncatedFallback = {
    before: { kind: 'text' as const, size: 100, text: 'prefix', truncated: true },
  }
  expect(canCacheFilePreview(truncatedFallback, true)).toBe(false)
  expect(canCacheFilePreview(truncatedFallback, false)).toBe(true)
})
