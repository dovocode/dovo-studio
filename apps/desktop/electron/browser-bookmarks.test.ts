import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const state = vi.hoisted(() => ({ root: '' }))
vi.mock('electron', () => ({ app: { getPath: () => state.root } }))

import { createBrowserBookmarks } from './browser-bookmarks'

beforeEach(async () => {
  state.root = await mkdtemp(join(tmpdir(), 'browser-bookmarks-'))
})

afterEach(async () => {
  await rm(state.root, { recursive: true, force: true })
})

it('preserves exact child indices across getTree, getChildren, search and handles non-positive getRecent', () => {
  const bookmarks = createBrowserBookmarks('private:test', () => {})
  const first = bookmarks.create({ parentId: '1', title: 'Alpha Docs', url: 'https://a.test/docs' })
  const second = bookmarks.create({ parentId: '1', title: 'Beta Home', url: 'https://b.test/' })
  const third = bookmarks.create({
    parentId: '1',
    index: 1,
    title: 'Middle',
    url: 'https://m.test/',
  })

  expect(first.index).toBe(0)
  expect(second.index).toBe(1)
  expect(third.index).toBe(1)

  const treeChildren = bookmarks.getTree()[0]!.children![0]!.children!
  expect(treeChildren.map((n) => [n.id, n.index])).toEqual([
    [first.id, 0],
    [third.id, 1],
    [second.id, 2],
  ])
  expect(bookmarks.getChildren('1').map((n) => [n.id, n.index])).toEqual([
    [first.id, 0],
    [third.id, 1],
    [second.id, 2],
  ])
  expect(bookmarks.search('middle')).toMatchObject([{ id: third.id, index: 1 }])
  expect(bookmarks.search('docs https://a.test')).toMatchObject([{ id: first.id, index: 0 }])
  expect(bookmarks.getRecent(0)).toEqual([])
  expect(bookmarks.getRecent(-2)).toEqual([])
  expect(bookmarks.getRecent(1)).toHaveLength(1)
})

it('guards against cyclic bookmark trees loaded from disk without hanging', async () => {
  const dir = join(state.root, 'browser-bookmarks')
  await mkdir(dir, { recursive: true })
  const now = Date.now()
  await writeFile(
    join(dir, 'cyclic.json'),
    JSON.stringify({
      version: 1,
      nextId: 5,
      nodes: {
        '0': { id: '0', title: '', dateAdded: now, dateGroupModified: now, children: ['1', '2'] },
        '1': { id: '1', parentId: '0', title: 'Bookmarks Bar', dateAdded: now, children: ['3'] },
        '2': { id: '2', parentId: '0', title: 'Other Bookmarks', dateAdded: now, children: [] },
        '3': { id: '3', parentId: '4', title: 'Folder A', dateAdded: now, children: ['4'] },
        '4': { id: '4', parentId: '3', title: 'Folder B', dateAdded: now, children: ['3'] },
      },
    }),
  )
  const bookmarks = createBrowserBookmarks('cyclic', () => {})
  const tree = bookmarks.getTree()
  expect(tree[0]!.children![0]!.children).toHaveLength(1)
  // move() checks isDescendant() — must terminate cleanly without hanging on the cycle.
  expect(() => bookmarks.move('3', { parentId: '4' })).toThrow('Cannot move a folder into itself')
})
