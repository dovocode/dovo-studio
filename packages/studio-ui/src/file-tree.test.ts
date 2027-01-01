import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vite-plus/test'
import { FileBrowserTree } from './file-tree'

it('names each file with its change category, counts, review and viewing state', () => {
  const html = renderToStaticMarkup(
    createElement(FileBrowserTree, {
      files: [
        { path: 'a.ts', changeKind: 'normal', additions: 3, deletions: 2, viewed: true },
        { path: 'b.md', changeKind: 'docs', deletions: 4, changedSinceViewed: true },
        { path: 'c.test.ts', changeKind: 'tests', viewed: false },
        { path: 'untouched' },
      ],
      onSelect: () => {},
      draftBadges: new Map([
        ['a.ts', 'draft'],
        ['b.md', 'stale'],
        ['c.test.ts', 'pending'],
      ] as const),
    }),
  )
  expect(html).toContain('aria-label="a.ts, Code, 3 additions, 2 deletions, Draft, viewed"')
  expect(html).toContain(
    'aria-label="b.md, Docs, 0 additions, 4 deletions, Stale, changed since viewed"',
  )
  expect(html).toContain('aria-label="c.test.ts, Tests, Pending, unviewed"')
  expect(html).toContain('aria-label="untouched"')
})
