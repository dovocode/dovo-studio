import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import type { BrowserStorageBridge, BrowserStorageCommand } from '@dovo/protocol'
import {
  flushSharedBrowserStorage,
  hydrateSharedBrowserStorage,
  recordSharedBrowserStorageVisit,
  saveSharedBrowserLibrary,
  saveSharedBrowserTabs,
  type BrowserTab,
} from './shared-browser-tabs'

function createMemoryStorage(): Storage {
  const data = new Map<string, string>()
  return {
    get length() {
      return data.size
    },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (index) => [...data.keys()][index] ?? null,
    removeItem: (key) => {
      data.delete(key)
    },
    setItem: (key, value) => {
      data.set(key, String(value))
    },
  }
}

const sampleTab: BrowserTab = {
  id: 'tab-1',
  url: 'https://docs.example.test/guide',
  title: 'Guide',
  kind: 'web',
  profileId: 'default',
  pinned: true,
  homeUrl: 'https://docs.example.test/guide',
}

describe('shared-browser-tabs SQLite storage bridge wiring', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryStorage())
    vi.stubGlobal('sessionStorage', createMemoryStorage())
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('migrates existing localStorage tabs and bookmarks into SQLite when SQLite boots empty', async () => {
    saveSharedBrowserTabs({ active: sampleTab.id, tabs: [sampleTab] }, 'main', undefined)
    saveSharedBrowserLibrary({ bookmarks: [sampleTab], visits: [] }, undefined)

    const calls: BrowserStorageCommand[] = []
    const bridge: BrowserStorageBridge = async (command) => {
      calls.push(command)
      if (command.action === 'boot') {
        return {
          activeWindowId: 'main',
          activeTabId: null,
          tabs: [],
          totalWindowCount: 0,
          totalTabCount: 0,
          hasMoreWindows: false,
          schemaVersion: 2,
          appliedSeq: 0,
          recoveredFromCorruption: false,
        }
      }
      return { ok: true }
    }

    const result = await hydrateSharedBrowserStorage('main', bridge)
    expect(result.migrated).toBe(true)
    expect(calls.map((entry) => entry.action)).toEqual([
      'boot',
      'save-window',
      'save-bookmarks',
      'flush',
    ])
    const saveWindow = calls.find((entry) => entry.action === 'save-window')
    expect(saveWindow && saveWindow.action === 'save-window' ? saveWindow.tabs[0]?.url : '').toBe(
      sampleTab.url,
    )
  })

  it('hydrates tabs and bookmarks from SQLite when localStorage is empty', async () => {
    const bridge: BrowserStorageBridge = async (command) => {
      if (command.action === 'boot') {
        return {
          activeWindowId: 'main',
          activeTabId: sampleTab.id,
          tabs: [
            {
              id: sampleTab.id,
              windowId: 'main',
              position: 0,
              url: sampleTab.url,
              title: sampleTab.title,
              kind: 'web',
              profileId: 'default',
              pinned: true,
              homeUrl: sampleTab.homeUrl,
              updatedAt: 100,
              payloadJson: JSON.stringify(sampleTab),
            },
          ],
          totalWindowCount: 1,
          totalTabCount: 1,
          hasMoreWindows: false,
          schemaVersion: 2,
          appliedSeq: 3,
          recoveredFromCorruption: false,
        }
      }
      if (command.action === 'load-full') {
        return {
          windows: [{ id: 'main', activeTabId: sampleTab.id, isActive: true, updatedAt: 100 }],
          tabs: [],
          bookmarks: [
            {
              id: 'bm-1',
              url: 'https://notes.example.test/',
              title: 'Notes',
              position: 0,
              updatedAt: 100,
            },
          ],
          schemaVersion: 2,
          appliedSeq: 3,
        }
      }
      return { ok: true }
    }

    const result = await hydrateSharedBrowserStorage('main', bridge)
    expect(result.migrated).toBe(false)
    expect(result.tabs?.active).toBe(sampleTab.id)
    expect(result.tabs?.tabs[0]?.pinned).toBe(true)
    expect(result.bookmarks?.[0]?.url).toBe('https://notes.example.test/')
  })

  it('mirrors saves, visits, and flushes to the desktop SQLite bridge', () => {
    const calls: BrowserStorageCommand[] = []
    const bridge: BrowserStorageBridge = async (command) => {
      calls.push(command)
      return { ok: true }
    }

    saveSharedBrowserTabs({ active: sampleTab.id, tabs: [sampleTab] }, 'main', bridge)
    saveSharedBrowserLibrary({ bookmarks: [sampleTab], visits: [] }, bridge)
    recordSharedBrowserStorageVisit('https://docs.example.test/guide', 'Guide', bridge)
    flushSharedBrowserStorage(bridge)

    expect(calls.map((entry) => entry.action)).toEqual([
      'save-window',
      'save-bookmarks',
      'record-visit',
      'flush',
    ])
  })
})
