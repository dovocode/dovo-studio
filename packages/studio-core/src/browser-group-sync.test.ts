import { it, expect } from 'vite-plus/test'
import { groupLinks, applyGroupLinks } from './browser-group-sync'
import type { PinTab } from './browser-pins'
const source: PinTab = {
  id: 'a',
  profileId: 'work',
  url: 'https://test/',
  kind: 'web',
  groupName: 'Work',
  groupColor: 'green',
}
const create = (url: string): PinTab => ({ kind: 'web', id: 'b', url, profileId: 'work' })
it('keeps pins, private tabs and other profiles out of shared groups', () => {
  const skipped = [
    { ...source, pinned: true },
    { ...source, profileId: 'private-00000000-0000-4000-8000-000000000001' },
    { ...source, profileId: 'other' },
    { ...source, previewOf: 'a' },
  ]
  expect(groupLinks([source, ...skipped], source)).toEqual([
    { url: source.url, title: 'green', folder: 'Work' },
  ])
  const next = applyGroupLinks(
    [source, ...skipped],
    source,
    groupLinks([source], source),
    [],
    create,
  )
  expect(next[0].groupName).toBeUndefined()
  expect(next.slice(1)).toEqual(skipped)
})
it('shares a group change and reuses an open page without closing any pages', () => {
  const added = { url: 'https://new.test/', folder: 'Shared', title: 'orange' }
  const links = [{ ...added, url: source.url }, added]
  const result = applyGroupLinks(
    [source, create(added.url)],
    source,
    groupLinks([source], source),
    links,
    create,
  )
  expect(result.map((t) => t.id)).toEqual(['a', 'b'])
  expect(groupLinks(result, source)).toEqual(links)
  expect(() => applyGroupLinks(result, source, [], [], create)).toThrow(/changed/)
  expect(() =>
    applyGroupLinks(
      [source],
      source,
      groupLinks([source], source),
      [{ ...added, title: 'invalid' }],
      create,
    ),
  ).toThrow(/color/)
})
