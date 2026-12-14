import { expect, it } from 'vite-plus/test'
import { observePins, pinProfile, reconcilePins, type PinTab } from './browser-pins'

const homeUrl = 'https://home.test/'
const work: PinTab = {
  kind: 'web',
  profileId: 'work',
  id: 'w',
  pinned: true,
  homeUrl,
  url: 'https://home.test/private-document',
}
const phone: PinTab = {
  kind: 'remote',
  runtimeId: 'computer',
  profileId: 'work',
  id: 'other',
  url: '',
}
const profiles = [pinProfile(work)!, pinProfile(phone)!]
const create = (tab: PinTab, url: string): PinTab => ({
  kind: tab.kind,
  profileId: tab.profileId,
  runtimeId: tab.runtimeId,
  id: 'new-' + url,
  url,
  pinned: true,
  homeUrl: url,
})
const empty = { urls: [], removed: [] }
const join = (tabs: PinTab[]) => reconcilePins(tabs, profiles, new Map(), empty, create, 1)
it('shares only saved home addresses in explicitly joined profiles and keeps the selected document', () => {
  const extra: PinTab[] = [
    { ...work, id: 'unselected', profileId: 'personal', homeUrl: 'https://unselected.test/' },
    { ...work, id: 'private', profileId: 'private-00000000-0000-4000-8000-000000000001' },
    { ...work, id: 'preview', previewOf: 'w' },
    { ...work, id: 'pending', pendingWindow: true },
    { ...work, id: 'unsafe', homeUrl: 'https://user:pass@home.test/' },
    { ...work, id: 'file', homeUrl: 'file:///private' },
    { ...phone, id: 'unpaired', runtimeId: undefined },
  ]
  expect(extra.slice(1, 4).map(pinProfile)).toEqual([undefined, undefined, undefined])
  const first = join([work, phone, ...extra])
  expect(first.homes).toEqual({ urls: [homeUrl], removed: [] })
  expect(first.tabs).toEqual([work, phone, ...extra, create(phone, homeUrl)])
  const repeated = reconcilePins(
    first.tabs,
    profiles,
    observePins(first.tabs, profiles),
    first.homes,
    create,
    2,
  )
  expect(repeated.changed).toBe(false)
})
it('reuses an open tab and removes a shared pin without closing either page or resurrecting it on restart', () => {
  const match = { ...phone, url: 'https://home.test', settledAt: 10 }
  const first = join([work, match])
  expect(first.tabs).toHaveLength(2)
  expect(first.tabs[1]).toMatchObject({ id: match.id, pinned: true, homeUrl, settledAt: undefined })
  const next = reconcilePins(
    [work, match],
    profiles,
    observePins(first.tabs, profiles),
    first.homes,
    create,
    2,
  )
  expect(next.tabs[0]).toMatchObject({ id: work.id, pinned: false, url: work.url })
  expect(next.homes.urls).toEqual([])
  expect(next.homes.removed).toHaveLength(1)
  expect(JSON.stringify(next.homes)).not.toContain('home.test')
  const stale = reconcilePins([work], profiles, new Map(), next.homes, create, 3)
  expect(stale.tabs[0].pinned).toBe(false)
  const restored = reconcilePins(
    [work],
    profiles,
    observePins(stale.tabs, profiles),
    stale.homes,
    create,
    4,
  )
  expect(restored.homes).toEqual(first.homes)
})
it('keeps new remote pins through a local home edit and ignores missing or moved tabs', () => {
  const previous = observePins([work], profiles)
  const remote = { urls: [homeUrl, 'http://lan.test/'], removed: [] }
  const next = reconcilePins(
    [{ ...work, homeUrl: 'https://edited.test/' }],
    profiles,
    previous,
    remote,
    create,
    1,
  )
  expect(next.homes.urls).toEqual(['http://lan.test/', 'https://edited.test/'])
  for (const tabs of [[], [{ ...work, detached: 'window' }], [{ ...work, profileId: 'other' }]]) {
    expect(reconcilePins(tabs, profiles, previous, remote, create, 1).homes).toEqual(remote)
  }
})
it('rejects invalid addresses and full destinations before applying partial changes', () => {
  const full = [work, ...Array.from({ length: 99 }, (_, i) => ({ ...phone, id: String(i) }))]
  expect(() => join(full)).toThrow(/100-tab/)
  expect(full.filter((tab) => tab.pinned)).toEqual([work])
  expect(() =>
    reconcilePins(
      [work],
      profiles,
      new Map(),
      { urls: ['javascript:alert(1)'], removed: [] },
      create,
      1,
    ),
  ).toThrow(/invalid web/)
})
