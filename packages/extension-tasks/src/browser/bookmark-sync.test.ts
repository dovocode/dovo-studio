import { it, expect } from 'vite-plus/test'
import { mergeReplica, applyReplica, sameBookmarks } from './bookmark-sync'
import type { BrowserTab } from './shared-browser-tabs'
const page = { url: 'http://local.test/', title: 'Local' }
const other = { url: 'https://remote.test/', title: 'Remote' }
const here = { ...page, folder: 'Home' }
const there = { ...page, folder: 'Work' }
const copy = { links: [page], removed: [] }
const tab: BrowserTab = { ...page, id: 'page', profileId: 'work', kind: 'web' }
it('combines concurrent additions, propagates deletion and supports restoring the deleted link', () => {
  const initial = mergeReplica(undefined, [other], copy)
  expect(initial.replica.links).toEqual([page, other])
  const removed = mergeReplica(copy, [], initial.replica).replica
  expect(removed).toEqual({ links: [other], removed: [page] })
  expect(mergeReplica(copy, [page], removed).replica).toEqual(removed)
  expect(mergeReplica(removed, [other, page], removed).replica).toEqual({
    links: [other, page],
    removed: [],
  })
  expect(mergeReplica(undefined, [page], removed).conflicts).toHaveLength(1)
})
it('resolves only the specific edits reviewed and surfaces deletion versus a move', () => {
  const remote = { links: [there], removed: [] }
  const { conflicts } = mergeReplica(copy, [here], remote)
  expect(conflicts).toEqual([{ url: page.url, local: here, remote: there }])
  const answer = { conflict: conflicts[0]!, keep: 'local' as const }
  expect(mergeReplica(copy, [here], remote, [answer]).replica.links).toEqual([here])
  expect(mergeReplica(copy, [], remote, [answer]).conflicts).toHaveLength(1)
  expect(
    mergeReplica(copy, [here], { links: [{ ...there, title: 'New' }], removed: [] }, [answer])
      .conflicts,
  ).toHaveLength(1)
})
it('applies changes to one profile and rejects stale writes and invalid links', () => {
  const personal = { ...tab, profileId: 'home' }
  const file = { ...tab, url: 'file:///tmp/test.pdf' }
  expect(applyReplica([tab, personal, file], tab, [page], [there])).toEqual([
    { ...tab, folder: 'Work' },
    personal,
    file,
  ])
  expect(applyReplica([tab, personal], tab, [page], [])).toEqual([personal])
  expect(() => applyReplica([{ ...tab, title: 'Late edit' }], tab, [page], [])).toThrow('changed')
  expect(() => applyReplica([tab], tab, [page], [{ ...page, url: 'javascript:void(0)' }])).toThrow(
    'invalid',
  )
})

it('ignores order and preserves both remote additions and edits made while saving', () => {
  expect(sameBookmarks([page, other], [other, page])).toBe(true)
  expect(sameBookmarks([page, other], [other, here])).toBe(false)
  const remote = { links: [page, other], removed: [] }
  expect(mergeReplica(copy, [here], remote).replica.links).toEqual([here, other])
  expect(mergeReplica(copy, [], remote).replica).toEqual({ links: [other], removed: [page] })
})
