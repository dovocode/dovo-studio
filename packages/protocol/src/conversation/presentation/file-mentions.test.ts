import { expect, it } from 'vite-plus/test'
import {
  explicitFileMentions,
  formatFileMention,
  insertMention,
  mentionQuery,
  normalizeSearchText,
  rankPaths,
} from './file-mentions.js'
import { composerReferences } from './composer-references.js'

it('finds the mention being typed and ignores e-mail addresses', () => {
  expect(mentionQuery('Look at @file:src/ma', 20)).toEqual({ start: 8, query: 'src/ma' })
  expect(mentionQuery('@file', 5)).toEqual({ start: 0, query: '' })
  expect(mentionQuery('mail me@example.com', 19)).toBeUndefined()
  expect(mentionQuery('@done and more', 14)).toBeUndefined()
})

it('inserts the chosen path in place of the query', () => {
  expect(insertMention('Fix @file:comp please', 4, 14, 'src/composer.tsx')).toEqual({
    text: 'Fix @file:src/composer.tsx  please',
    caret: 27,
  })
})

it('preserves literal and composer-encoded separators in quoted Windows paths', () => {
  const path = 'C:\\new folder\\test.ts'
  const literal = `@file:"${path}"`
  const inserted = insertMention('@file:', 0, 6, path).text
  expect(explicitFileMentions(literal).map((file) => file.path)).toEqual([path])
  expect(explicitFileMentions(inserted).map((file) => file.path)).toEqual([path])
  expect(explicitFileMentions('@file:"ordinary\\nfile.ts"')[0]?.path).toBe('ordinary\nfile.ts')
})

it('ranks file-name matches first and supports letters in order', () => {
  const paths = [
    'docs/composer-guide.md',
    'src/chat/composer.tsx',
    'src/composer/index.ts',
    'src/chat/thread.tsx',
  ]
  expect(rankPaths(paths, 'composer')).toEqual([
    'src/chat/composer.tsx',
    'docs/composer-guide.md',
    'src/composer/index.ts',
  ])
  expect(rankPaths(paths, 'cthr')).toEqual(['src/chat/thread.tsx'])
  expect(rankPaths(paths, '', 2)).toEqual(['src/chat/thread.tsx', 'src/chat/composer.tsx'])
})

it('keeps the best matches even when they occur late in a large catalog', () => {
  const paths = Array.from({ length: 10_000 }, (_, index) => `archive/component-${index}/index.ts`)
  paths.push('z/component.ts', 'a/component.ts', 'component.ts')
  expect(rankPaths(paths, 'component', 3)).toEqual([
    'component.ts',
    'a/component.ts',
    'z/component.ts',
  ])
  expect(rankPaths([...paths].reverse(), 'component', 3)).toEqual(rankPaths(paths, 'component', 3))
})

it('preserves score and alphabetical ordering across result limits', () => {
  const paths = ['ab.ts', 'ab.ts', 'folder/ab.ts', 'folder/cab.ts', 'a/b/file.ts', 'missing.ts']
  for (const query of ['', 'ab', 'AB', 'fbf', 'no-match']) {
    const all = rankPaths(paths, query, paths.length)
    for (const limit of [0, 1, 2, 4, 20])
      expect(rankPaths(paths, query, limit)).toEqual(all.slice(0, limit))
  }
})

it('formats local upload paths as @file mentions that parse back and render as file chips', () => {
  const plain = '/home/dominic/.dovo/uploads/task-1/abc/archive.tar.gz'
  expect(formatFileMention(plain)).toBe(`@file:${plain}`)

  const spaced = '/home/dominic/.dovo/uploads/task-1/abc/my "report" 2026.pdf'
  const formatted = formatFileMention(spaced)
  expect(formatted).toBe(`@file:${JSON.stringify(spaced)}`)
  expect(explicitFileMentions(formatted).map((file) => file.path)).toEqual([spaced])

  const references = composerReferences(`${formatted} `, { skills: [], mcpServers: [] })
  expect(references).toHaveLength(1)
  expect(references[0]?.kind).toBe('file')
  expect(references[0]?.label).toBe('my "report" 2026.pdf')
})

it('matches decomposed macOS NFD filenames and curly apostrophes against NFC ASCII queries', () => {
  const nfdCafe = 'docs/Cafe\u0301-notes.md'
  const curlyQuote = 'notes/Dominic\u2019s-plan.md'
  expect(normalizeSearchText('Cafe\u0301')).toBe('café')
  expect(normalizeSearchText('Dominic\u2019s')).toBe("dominic's")
  expect(rankPaths([nfdCafe, curlyQuote], 'Café')).toEqual([nfdCafe])
  expect(rankPaths([nfdCafe, curlyQuote], "Dominic's")).toEqual([curlyQuote])
})
