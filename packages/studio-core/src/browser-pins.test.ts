import { emptySharedPinnedTabs } from '@dovo/protocol'
import { expect, it } from 'vite-plus/test'
import {
  observePins,
  pinProfile,
  reconcileAutoPinnedTabs,
  reconcilePins,
  type PinTab,
} from './browser-pins'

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

it('automatically reconciles local pinned tabs across machines without resurrecting tombstones or leaking private tabs', () => {
  let seq = 0
  const nextId = () => `chg-${++seq}`
  const profileNames: Record<string, string> = { work: 'Milence', default: 'Default' }
  const makeLocal = (url: string, profileName?: string): PinTab => ({
    kind: 'web',
    profileId: profileName === 'Milence' ? 'work' : 'default',
    id: `auto-${url}`,
    url,
    homeUrl: url,
    pinned: true,
  })
  const privatePin: PinTab = {
    kind: 'web',
    profileId: 'private-00000000-0000-4000-8000-000000000001',
    id: 'priv',
    url: 'https://secret.test/',
    homeUrl: 'https://secret.test/',
    pinned: true,
  }

  // Machine A starts with a pinned tab in Milence + a private pin.
  const machineA = reconcileAutoPinnedTabs({
    tabs: [work, privatePin],
    localKind: 'web',
    previous: null,
    shared: emptySharedPinnedTabs(),
    profileNameOf: (id) => (id === 'default' ? undefined : profileNames[id]),
    create: makeLocal,
    now: 100,
    createChangeId: nextId,
  })
  expect(machineA.sharedChanged).toBe(true)
  expect(machineA.tabsChanged).toBe(false)
  expect(machineA.shared.entries).toEqual([
    {
      url: homeUrl,
      pinned: true,
      profileName: 'Milence',
      updatedAt: 100,
      changeId: 'chg-1',
    },
  ])

  // Machine B (empty local tabs) automatically receives the pin in its matching Milence profile.
  const machineB = reconcileAutoPinnedTabs({
    tabs: [],
    localKind: 'web',
    previous: null,
    shared: machineA.shared,
    profileNameOf: (id) => (id === 'default' ? undefined : profileNames[id]),
    create: makeLocal,
    now: 110,
    createChangeId: nextId,
  })
  expect(machineB.tabsChanged).toBe(true)
  expect(machineB.tabs).toEqual([makeLocal(homeUrl, 'Milence')])

  // Machine B explicitly unpins it -> propagates tombstone.
  const unpinnedOnB = reconcileAutoPinnedTabs({
    tabs: [{ ...machineB.tabs[0]!, pinned: false, homeUrl: undefined }],
    localKind: 'web',
    previous: machineB.observed,
    shared: machineB.shared,
    profileNameOf: (id) => (id === 'default' ? undefined : profileNames[id]),
    create: makeLocal,
    now: 120,
    createChangeId: nextId,
  })
  expect(unpinnedOnB.sharedChanged).toBe(true)
  expect(unpinnedOnB.shared.entries[0]?.pinned).toBe(false)

  // Stale Machine A restarts with `previous: null` still holding `work` pinned -> respects tombstone!
  const staleRestartA = reconcileAutoPinnedTabs({
    tabs: [work],
    localKind: 'web',
    previous: null,
    shared: unpinnedOnB.shared,
    profileNameOf: (id) => (id === 'default' ? undefined : profileNames[id]),
    create: makeLocal,
    now: 130,
    createChangeId: nextId,
  })
  expect(staleRestartA.sharedChanged).toBe(false)
  expect(staleRestartA.tabsChanged).toBe(true)
  expect(staleRestartA.tabs[0]?.pinned).toBe(false)
})

it('collapses duplicate local pinned tabs and trailing-slash variants during auto sync', () => {
  let seq = 0
  const nextId = () => `dup-${++seq}`
  const profileNames: Record<string, string> = { work: 'Milence', default: 'Default' }
  const makeLocal = (url: string, profileName?: string): PinTab => ({
    kind: 'web',
    profileId: profileName === 'Milence' ? 'work' : 'default',
    id: `auto-${url}`,
    url,
    homeUrl: url,
    pinned: true,
  })
  const duplicateTabs: PinTab[] = [
    {
      kind: 'web',
      profileId: 'default',
      id: 'dup-1',
      url: 'https://github.com/dovocode/dovo-studio',
      homeUrl: 'https://github.com/dovocode/dovo-studio',
      pinned: true,
      visitedAt: 10,
    },
    {
      kind: 'web',
      profileId: 'work',
      id: 'dup-2',
      url: 'https://github.com/dovocode/dovo-studio/pulls',
      homeUrl: 'https://github.com/dovocode/dovo-studio/',
      pinned: true,
      visitedAt: 20,
    },
    {
      kind: 'web',
      profileId: 'default',
      id: 'dup-3',
      url: 'https://github.com/dovocode/dovo-studio/',
      homeUrl: 'https://github.com/dovocode/dovo-studio/',
      pinned: true,
      visitedAt: 5,
    },
  ]
  const shared = {
    entries: [
      {
        url: 'https://github.com/dovocode/dovo-studio',
        pinned: true,
        profileName: 'Milence',
        updatedAt: 50,
        changeId: 'c-1',
      },
      {
        url: 'https://github.com/dovocode/dovo-studio/',
        pinned: true,
        profileName: 'Milence',
        updatedAt: 60,
        changeId: 'c-2',
      },
    ],
  }
  const reconciled = reconcileAutoPinnedTabs({
    tabs: duplicateTabs,
    localKind: 'web',
    previous: null,
    shared,
    profileNameOf: (id) => (id === 'default' ? undefined : profileNames[id]),
    create: makeLocal,
    now: 200,
    createChangeId: nextId,
  })
  expect(reconciled.tabsChanged).toBe(true)
  expect(reconciled.sharedChanged).toBe(true)
  expect(reconciled.shared.entries).toHaveLength(1)
  expect(reconciled.tabs).toHaveLength(1)
  // Keeps the matching profile tab that also has active navigation.
  expect(reconciled.tabs[0]?.id).toBe('dup-2')
})
