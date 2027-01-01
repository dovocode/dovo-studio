import { describe, expect, it, beforeEach } from 'vite-plus/test'
import type { BrowserTabState } from '@dovo/protocol'
import type { BrowserTab } from './shared-browser-tabs'
import {
  filterBrowserTabsByQuery,
  formatBrowserMemoryBadge,
  readPersistedSplitPair,
  readPersistedSplitRatio,
  savePersistedSplitPair,
  savePersistedSplitRatio,
} from './browser-split-helpers'

function makeTab(id: string, title: string, url: string): BrowserTab {
  return {
    id,
    kind: 'web',
    profileId: 'default',
    title,
    url,
  }
}

describe('browser-split-helpers', () => {
  beforeEach(() => {
    const store = new Map<string, string>()
    globalThis.localStorage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value)
      },
      removeItem: (key: string) => {
        store.delete(key)
      },
      clear: () => store.clear(),
      key: (index: number) => [...store.keys()][index] ?? null,
      get length() {
        return store.size
      },
    } as Storage
  })

  it('persists and clears split tab pairs per scope', () => {
    expect(readPersistedSplitPair('shared')).toBeUndefined()
    savePersistedSplitPair('shared', { left: 'tab-a', right: 'tab-b' })
    expect(readPersistedSplitPair('shared')).toEqual({ left: 'tab-a', right: 'tab-b' })
    savePersistedSplitPair('shared', undefined)
    expect(readPersistedSplitPair('shared')).toBeUndefined()
  })

  it('filters tabs across title, URL, and live BrowserTabState titles', () => {
    const tabs = [
      makeTab('1', 'Docs', 'https://docs.dovo.dev/intro'),
      makeTab('2', 'Pull Request', 'https://github.com/dovo/studio/pull/99'),
    ]
    const stateMap = new Map<string, BrowserTabState>([
      [
        '2',
        {
          key: 'k2',
          url: 'https://github.com/dovo/studio/pull/99',
          title: 'Fix reconnect race · PR #99',
          audible: false,
          muted: false,
          camera: false,
          microphone: false,
          screenSharing: false,
        },
      ],
    ])
    expect(filterBrowserTabsByQuery(tabs, 'reconnect pr', stateMap).map((t) => t.id)).toEqual(['2'])
    expect(filterBrowserTabsByQuery(tabs, 'docs.dovo', stateMap).map((t) => t.id)).toEqual(['1'])
    expect(filterBrowserTabsByQuery(tabs, '   ', stateMap)).toHaveLength(2)
  })

  it('falls back cleanly when localStorage throws SecurityError on opaque origins', () => {
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('Access is denied for this document.')
      },
    })
    try {
      expect(readPersistedSplitRatio('shared')).toBe(0.5)
      expect(() => savePersistedSplitRatio('shared', 0.4)).not.toThrow()
      expect(readPersistedSplitPair('shared')).toBeUndefined()
      expect(() => savePersistedSplitPair('shared', { left: 'a', right: 'b' })).not.toThrow()
    } finally {
      if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
    }
  })

  it('formats memory badges with threshold severity levels', () => {
    expect(formatBrowserMemoryBadge(undefined)).toBeUndefined()
    expect(formatBrowserMemoryBadge(0)).toBeUndefined()
    expect(formatBrowserMemoryBadge(128 * 1024)).toMatchObject({ label: '128 MB', level: 'normal' })
    expect(formatBrowserMemoryBadge(640 * 1024)).toMatchObject({ label: '640 MB', level: 'warn' })
    expect(formatBrowserMemoryBadge(1536 * 1024)).toMatchObject({ label: '1.5 GB', level: 'high' })
  })
})
