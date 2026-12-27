import { describe, expect, it } from 'vite-plus/test'
import { applySyncedBookmarks, applySyncedPins } from './bookmark-transfer'
import type { BrowserTab } from './shared-browser-tabs'

const selectedPersonalTab: BrowserTab = {
  id: 'tab-personal-active',
  url: 'https://personal.example/',
  title: 'Personal',
  profileId: 'personal',
  kind: 'web',
}

describe('applySyncedBookmarks (009-b1 renderer stability)', () => {
  it('preserves synced bookmark IDs and original profiles instead of reminting or reassigning', () => {
    const incoming: BrowserTab = {
      id: 'bm-stable-work-1',
      url: 'https://docs.work.example/guide',
      title: 'Work Guide',
      folder: 'Engineering',
      profileId: 'work',
      kind: 'web',
    }
    const afterFirstSync = applySyncedBookmarks([], [incoming], [], selectedPersonalTab)
    expect(afterFirstSync).toHaveLength(1)
    expect(afterFirstSync[0]?.id).toBe('bm-stable-work-1')
    expect(afterFirstSync[0]?.profileId).toBe('work')
    expect(afterFirstSync[0]?.folder).toBe('Engineering')

    // Second sync with updated title/folder keeps the same ID and updates in place.
    const edited: BrowserTab = {
      ...incoming,
      title: 'Work Guide (v2)',
      folder: 'Platform',
    }
    const afterSecondSync = applySyncedBookmarks(afterFirstSync, [edited], [], selectedPersonalTab)
    expect(afterSecondSync).toHaveLength(1)
    expect(afterSecondSync[0]?.id).toBe('bm-stable-work-1')
    expect(afterSecondSync[0]?.title).toBe('Work Guide (v2)')
    expect(afterSecondSync[0]?.folder).toBe('Platform')
    expect(afterSecondSync[0]?.profileId).toBe('work')
  })

  it('removes tombstoned bookmarks by ID', () => {
    const existing: BrowserTab[] = [
      {
        id: 'bm-keep',
        url: 'https://keep.example/',
        title: 'Keep',
        profileId: 'work',
        kind: 'web',
      },
      {
        id: 'bm-drop',
        url: 'https://drop.example/',
        title: 'Drop',
        profileId: 'work',
        kind: 'web',
      },
    ]
    const next = applySyncedBookmarks(existing, [], ['bm-drop'], selectedPersonalTab)
    expect(next.map((item) => item.id)).toEqual(['bm-keep'])
  })
})

describe('applySyncedPins (009-b2)', () => {
  it('applies remote edits to an existing pin instead of dropping them', () => {
    const localTabs: BrowserTab[] = [
      {
        id: 'pin-shared-1',
        url: 'https://app.example/old',
        homeUrl: 'https://app.example/old',
        title: 'Old Home',
        profileId: 'work',
        kind: 'web',
        pinned: true,
      },
    ]
    const remoteEditedPin: BrowserTab = {
      id: 'pin-shared-1',
      url: 'https://app.example/new-home',
      homeUrl: 'https://app.example/new-home',
      title: 'New Home',
      profileId: 'work',
      kind: 'web',
      pinned: true,
    }
    const next = applySyncedPins(localTabs, [remoteEditedPin], [], selectedPersonalTab)
    expect(next).toHaveLength(1)
    expect(next[0]?.id).toBe('pin-shared-1')
    expect(next[0]?.homeUrl).toBe('https://app.example/new-home')
    expect(next[0]?.url).toBe('https://app.example/new-home')
    expect(next[0]?.title).toBe('New Home')
    expect(next[0]?.pinned).toBe(true)
  })

  it('unpins removed pins and adds new remote pins with stable IDs', () => {
    const localTabs: BrowserTab[] = [
      {
        id: 'pin-remove',
        url: 'https://old.example/',
        homeUrl: 'https://old.example/',
        title: 'Old',
        profileId: 'work',
        kind: 'web',
        pinned: true,
      },
    ]
    const remoteAdded: BrowserTab = {
      id: 'pin-new',
      url: 'http://10.0.0.5:3000/dashboard',
      homeUrl: 'http://10.0.0.5:3000/dashboard',
      title: 'LAN Dashboard',
      profileId: 'work',
      kind: 'web',
      pinned: true,
    }
    const next = applySyncedPins(localTabs, [remoteAdded], ['pin-remove'], selectedPersonalTab)
    expect(next.find((t) => t.id === 'pin-remove')?.pinned).toBe(false)
    expect(next.find((t) => t.id === 'pin-new')).toMatchObject({
      id: 'pin-new',
      homeUrl: 'http://10.0.0.5:3000/dashboard',
      profileId: 'work',
      pinned: true,
    })
  })
})
