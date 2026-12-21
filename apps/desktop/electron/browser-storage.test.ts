import { describe, expect, it } from 'vite-plus/test'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  computeZeroRecomputeFrecency,
  createCoalescingStorageWriter,
  mergeTieredSnapshots,
  openBrowserStorage,
  type StoredBrowserTab,
} from './browser-storage.js'

describe('SQLite WAL browser storage', () => {
  it('guarantees mergeTieredSnapshots(loadTieredSnapshot) === loadFullSnapshot in one consistent snapshot', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dovo-storage-tiered-'))
    const dbPath = join(dir, 'browser.sqlite')
    const store = openBrowserStorage(dbPath)
    try {
      const mainTabs: StoredBrowserTab[] = [
        {
          id: 't1',
          windowId: 'main',
          url: 'https://github.com/dovo/studio',
          title: 'Dovo Studio',
          profileId: 'work',
          pinned: true,
          position: 0,
          visitedAt: 1000,
        },
        {
          id: 't2',
          windowId: 'main',
          url: 'http://100.64.1.2:3000/app',
          title: 'Local Dev',
          profileId: 'work',
          pinned: false,
          position: 1,
          visitedAt: 2000,
        },
      ]
      const auxTabs: StoredBrowserTab[] = [
        {
          id: 't3',
          windowId: 'aux-1',
          url: 'https://docs.example.com/',
          title: 'Docs',
          profileId: 'personal',
          pinned: false,
          position: 0,
          visitedAt: 1500,
        },
      ]
      store.saveWindowTabs('main', 't2', mainTabs, { markActiveWindow: true })
      store.saveWindowTabs('aux-1', 't3', auxTabs)
      store.saveBookmarks([
        {
          id: 'bm-1',
          url: 'https://github.com/',
          title: 'GitHub',
          folder: 'Work',
          position: 0,
          updatedAt: 3000,
        },
      ])

      const tiered = store.loadTieredSnapshot('main')
      expect(tiered.boot.tabs.map((t) => t.id)).toEqual(['t1', 't2'])
      expect(tiered.deferred.tabs.map((t) => t.id)).toEqual(['t3'])
      expect(tiered.deferred.bookmarks.map((b) => b.id)).toEqual(['bm-1'])

      const full = store.loadFullSnapshot()
      expect(mergeTieredSnapshots(tiered)).toEqual(full)
    } finally {
      store.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('indexes history with FTS5 and zero-recompute frecency while stripping OAuth params', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dovo-storage-fts-'))
    const store = openBrowserStorage(join(dir, 'browser.sqlite'))
    try {
      const t0 = 1_750_000_000_000
      const oldFrecency = computeZeroRecomputeFrecency(1, t0 - 30 * 86_400_000)
      const recentFrecency = computeZeroRecomputeFrecency(1, t0)
      expect(recentFrecency).toBeGreaterThan(oldFrecency)

      store.recordVisit(
        'https://docs.rust-lang.org/book/',
        'The Rust Programming Language',
        t0 - 20 * 86_400_000,
      )
      store.recordVisit(
        'https://github.com/dovo/studio?code=SECRET_OAUTH_CODE&tab=prs',
        'Dovo PRs',
        t0,
      )
      store.recordVisit(
        'https://github.com/dovo/studio?access_token=SECRET_AT&tab=prs',
        'Dovo PRs',
        t0 + 1000,
      )

      const prHits = store.searchHistory('dovo')
      expect(prHits.length).toBe(1)
      expect(prHits[0]?.url).toBe('https://github.com/dovo/studio?tab=prs')
      expect(prHits[0]?.url).not.toContain('SECRET_')
      expect(prHits[0]?.visitCount).toBe(2)

      const allOrdered = store.searchHistory('')
      expect(allOrdered[0]?.url).toContain('github.com')
      expect(allOrdered.at(-1)?.url).toContain('rust-lang.org')
    } finally {
      store.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('coalesces bursty window writes and tracks monotonic applied_seq', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dovo-storage-writer-'))
    const store = openBrowserStorage(join(dir, 'browser.sqlite'))
    try {
      const writer = createCoalescingStorageWriter(store, { debounceMs: 500 })
      for (let i = 0; i < 10; i++) {
        writer.enqueueWindowTabs(
          'main',
          `tab-${i}`,
          [
            {
              id: `tab-${i}`,
              windowId: 'main',
              url: `https://example.com/${i}`,
              title: `Page ${i}`,
              profileId: 'default',
              pinned: false,
              position: 0,
              visitedAt: i,
            },
          ],
          { markActiveWindow: true },
        )
      }
      const seq = writer.flush()
      expect(seq).toBeGreaterThan(0)
      const stats = writer.stats()
      expect(stats.queuedWrites).toBe(10)
      expect(stats.coalescedWrites).toBe(9)
      expect(stats.flushedWrites).toBe(1)
      expect(store.loadFullSnapshot().tabs[0]?.id).toBe('tab-9')
    } finally {
      store.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('migrates legacy JSON with byte-verified premigration backup, quarantines corrupt DBs, and never starts empty', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dovo-storage-migrate-'))
    const dbPath = join(dir, 'browser.sqlite')
    const legacyPath = join(dir, 'legacy-tabs.json')
    const legacyData = {
      activeWindowId: 'main',
      tabs: [
        {
          id: 'legacy-1',
          windowId: 'main',
          url: 'http://192.168.1.5:3000/',
          title: 'LAN App',
          profileId: 'default',
          pinned: true,
          position: 0,
          visitedAt: 10,
        },
        {
          id: 'legacy-2',
          windowId: 'main',
          url: 'https://github.com/dovo',
          title: 'GitHub',
          profileId: 'default',
          pinned: false,
          position: 1,
          visitedAt: 20,
        },
      ],
      bookmarks: [
        {
          id: 'bm-1',
          url: 'https://news.ycombinator.com/',
          title: 'HN',
          folder: '',
          position: 0,
          updatedAt: 30,
        },
      ],
      history: [
        { url: 'https://github.com/dovo', title: 'GitHub', visitCount: 5, lastVisitMs: 50 },
      ],
    }
    writeFileSync(legacyPath, JSON.stringify(legacyData))

    const store = openBrowserStorage(dbPath)
    const { backupPath, imported } = store.migrateFromLegacyJson(legacyPath)
    expect(imported).toEqual({ tabs: 2, history: 1, bookmarks: 1 })
    expect(existsSync(backupPath)).toBe(true)
    expect(Buffer.compare(readFileSync(legacyPath), readFileSync(backupPath))).toBe(0)
    store.close()

    // Corrupt the SQLite file on disk -> reopen must quarantine it AND recover from backup instead of starting empty!
    writeFileSync(dbPath, Buffer.from('THIS IS NOT A VALID SQLITE DATABASE FILE!!!'))
    const recovered = openBrowserStorage(dbPath)
    try {
      const st = recovered.stats()
      expect(st.quarantinedCorruptPath).toContain('.corrupt-')
      expect(existsSync(st.quarantinedCorruptPath!)).toBe(true)
      expect(st.recoveredFromBackup).toBe(backupPath)
      const full = recovered.loadFullSnapshot()
      expect(full.tabs.map((t) => t.id)).toEqual(['legacy-1', 'legacy-2'])
      expect(full.bookmarks.map((b) => b.id)).toEqual(['bm-1'])
    } finally {
      recovered.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('sanitizes undefined optional bookmark and tab bind parameters without throwing', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dovo-storage-undefined-binds-'))
    const store = openBrowserStorage(join(dir, 'browser.sqlite'))
    try {
      store.saveBookmarks([
        {
          id: 'bm-missing-fields',
          url: 'https://example.com/?code=SECRET',
          title: undefined as unknown as string,
          folder: undefined,
          position: Number.NaN,
          updatedAt: undefined as unknown as number,
        },
      ])
      store.saveWindowTabs(
        'main',
        undefined as unknown as string | null,
        [
          {
            id: 'tab-missing-fields',
            windowId: 'main',
            url: 'https://example.org/docs',
            title: undefined as unknown as string,
            profileId: undefined as unknown as string,
            pinned: false,
            groupId: undefined,
            position: Number.NaN,
            visitedAt: undefined as unknown as number,
            extra: undefined,
          },
        ],
        { markActiveWindow: true },
      )

      const full = store.loadFullSnapshot()
      expect(full.bookmarks).toHaveLength(1)
      expect(full.bookmarks[0]).toMatchObject({
        id: 'bm-missing-fields',
        url: 'https://example.com/',
        title: '',
        folder: '',
        position: 0,
      })
      expect(full.tabs).toHaveLength(1)
      expect(full.tabs[0]).toMatchObject({
        id: 'tab-missing-fields',
        windowId: 'main',
        url: 'https://example.org/docs',
        title: '',
        profileId: 'default',
        pinned: false,
        position: 0,
        visitedAt: 0,
      })
      expect(full.windows[0]?.activeTabId).toBeNull()
    } finally {
      store.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('catches and reports errors from the debounced flush timer instead of crashing', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dovo-storage-timer-catch-'))
    const store = openBrowserStorage(join(dir, 'browser.sqlite'))
    const errors: unknown[] = []
    try {
      const failingStore = {
        ...store,
        saveBookmarks: () => {
          throw new TypeError('simulated sqlite bind failure')
        },
      }
      const writer = createCoalescingStorageWriter(failingStore, {
        debounceMs: 5,
        onError: (error) => errors.push(error),
      })
      writer.enqueueBookmarks([
        {
          id: 'bm-err',
          url: 'https://example.com/',
          title: 'Err',
          folder: undefined,
          position: 0,
          updatedAt: 100,
        },
      ])

      await new Promise((resolve) => setTimeout(resolve, 40))
      expect(errors).toHaveLength(1)
      expect(errors[0]).toBeInstanceOf(TypeError)
      expect(writer.stats().pendingCount).toBe(0)
    } finally {
      store.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
