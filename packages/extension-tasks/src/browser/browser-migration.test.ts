import { describe, expect, it } from 'vite-plus/test'
import {
  mergeBookmarks,
  mergeBrowserHistory,
  normalizeBrowserTabGroupColor,
  restoredLinkTabs,
} from './bookmark-transfer'
import {
  buildDovoMigrationBundle,
  DOVO_MIGRATION_FORMAT,
  DOVO_MIGRATION_VERSION,
  parseChromeBookmarksJson,
  parseChromeHistoryCsv,
  parseChromeHistoryJson,
  parseChromeTabsJson,
  parseExportTimestamp,
  parseMigrationFile,
  parseMigrationFiles,
  serializeDovoMigrationBundle,
} from './browser-migration'
import { readChosenMigrationFiles } from './browser-migration-panel'
import { bookmarkLimit, visitLimit, type BrowserTab } from './shared-browser-tabs'

const NOW = Date.UTC(2026, 11, 14, 7, 0, 0)

const localTarget: BrowserTab = {
  id: 'target-local',
  kind: 'web',
  url: 'http://localhost:3000/',
  title: 'Local workspace',
  profileId: 'work',
}

const remoteTarget: BrowserTab = {
  id: 'target-remote',
  kind: 'remote',
  runtimeId: 'mac-studio',
  url: 'http://vpn.internal:8080/',
  title: 'Remote workspace',
  profileId: 'personal',
}

const privateTarget: BrowserTab = {
  id: 'target-private',
  kind: 'web',
  url: 'https://example.com/',
  title: 'Private',
  profileId: 'private-00000000-0000-4000-8000-000000000001',
}

describe('Chrome Bookmarks JSON import', () => {
  it('parses extensionless Chrome Bookmarks JSON with nested folders, HTTP LAN links and skips unsafe URLs', () => {
    const chromeBookmarks = {
      checksum: 'abc123',
      version: 1,
      roots: {
        bookmark_bar: {
          name: 'Bookmarks bar',
          type: 'folder',
          children: [
            {
              name: 'Local API',
              type: 'url',
              url: 'http://100.64.0.10:3000/health',
            },
            {
              name: 'CI/CD',
              type: 'folder',
              children: [
                {
                  name: 'Build Dashboard',
                  type: 'url',
                  url: 'https://ci.example.test/builds',
                },
                {
                  name: 'Duplicate Dashboard',
                  type: 'url',
                  url: 'https://ci.example.test/builds',
                },
                {
                  name: 'Chrome Settings',
                  type: 'url',
                  url: 'chrome://settings',
                },
                {
                  name: 'Credentialed',
                  type: 'url',
                  url: 'https://admin:secret@internal.test/',
                },
                {
                  name: 'Scriptlet',
                  type: 'url',
                  url: 'javascript:alert(1)',
                },
              ],
            },
          ],
        },
        other: {
          name: 'Other bookmarks',
          type: 'folder',
          children: [
            {
              name: 'Local file',
              type: 'url',
              url: 'file:///Users/alice/notes.pdf',
            },
            {
              name: 'Docs',
              type: 'url',
              url: 'http://dev.lan/docs',
            },
          ],
        },
        synced: {
          name: 'Mobile bookmarks',
          type: 'folder',
          children: [],
        },
      },
    }

    const result = parseMigrationFile({
      name: 'Bookmarks',
      text: JSON.stringify(chromeBookmarks),
    })

    expect(result.sources).toEqual(['chrome-bookmarks-json'])
    expect(result.bookmarks).toEqual([
      {
        url: 'http://100.64.0.10:3000/health',
        title: 'Local API',
        folder: 'Bookmarks bar',
      },
      {
        url: 'https://ci.example.test/builds',
        title: 'Build Dashboard',
        folder: 'Bookmarks bar/CI∕CD',
      },
      {
        url: 'http://dev.lan/docs',
        title: 'Docs',
        folder: 'Other bookmarks',
      },
    ])
    expect(result.skipped).toEqual({ bookmarks: 4, history: 0, tabs: 0 })
    expect(result.warnings).toEqual([])
  })

  it('caps oversized Chrome Bookmarks JSON at bookmarkLimit and warns', () => {
    const children = Array.from({ length: bookmarkLimit + 5 }, (_, index) => ({
      name: `Site ${index}`,
      type: 'url',
      url: `https://example.test/p/${index}`,
    }))
    const parsed = parseChromeBookmarksJson({
      version: 1,
      roots: { bookmark_bar: { name: 'Bar', type: 'folder', children } },
    })
    expect(parsed.bookmarks).toHaveLength(bookmarkLimit)
    expect(parsed.warnings[0]).toContain('5 additional bookmarks omitted')
  })
})

describe('Chrome history exports (JSON & CSV)', () => {
  it('parses Google Takeout BrowserHistory.json with microsecond timestamps and deduplicates newest-first', () => {
    const takeout = {
      'Browser History': [
        {
          title: 'Older visit',
          url: 'https://docs.example.test/guide',
          time_usec: (NOW - 60_000) * 1000,
          page_transition: 'LINK',
        },
        {
          title: 'Newer visit',
          url: 'https://docs.example.test/guide',
          time_usec: (NOW - 10_000) * 1000,
          page_transition: 'TYPED',
        },
        {
          title: 'VPN status',
          url: 'http://100.64.0.5:8080/status',
          time_usec: (NOW - 30_000) * 1000,
        },
        {
          title: 'Extensions page',
          url: 'chrome-extension://abcdef/popup.html',
          time_usec: (NOW - 5_000) * 1000,
        },
      ],
    }

    const result = parseMigrationFile(
      { name: 'BrowserHistory.json', text: JSON.stringify(takeout) },
      { now: NOW },
    )

    expect(result.sources).toEqual(['chrome-history-json'])
    expect(result.history).toEqual([
      {
        url: 'https://docs.example.test/guide',
        title: 'Newer visit',
        visitedAt: NOW - 10_000,
      },
      {
        url: 'http://100.64.0.5:8080/status',
        title: 'VPN status',
        visitedAt: NOW - 30_000,
      },
    ])
    expect(result.skipped.history).toBe(1)
  })

  it('parses Chrome WebKit 1601 microsecond timestamps and generic history arrays', () => {
    const unixMs = NOW - 5_000
    const chromeWebkitUsec = (unixMs + 11_644_473_600_000) * 1000
    expect(parseExportTimestamp(chromeWebkitUsec, NOW)).toBe(unixMs)

    const result = parseChromeHistoryJson(
      [
        {
          url: 'https://a.test/',
          title: 'Site A',
          last_visit_time: chromeWebkitUsec,
        },
        {
          url: 'http://localhost:5173/',
          title: 'Dev Server',
          lastVisitTime: NOW - 1_000,
        },
      ],
      NOW,
    )
    expect(result.history).toEqual([
      { url: 'http://localhost:5173/', title: 'Dev Server', visitedAt: NOW - 1_000 },
      { url: 'https://a.test/', title: 'Site A', visitedAt: unixMs },
    ])
  })

  it('parses Chrome history CSV exports including quoted commas, BOM and date+time columns', () => {
    const csv = [
      '\uFEFFdate,time,title,url,visitCount',
      '2026-12-14,06:30:00Z,"Docs, ""v2"" Guide",https://docs.example.test/v2,4',
      '2026-12-14,06:45:00Z,Local App,http://router.lan:8080/,2',
      '2026-12-14,06:50:00Z,Bad,chrome://history,1',
      '2026-12-14,06:51:00Z,Creds,https://user:pass@example.test/,1',
    ].join('\r\n')

    const result = parseMigrationFile({ name: 'chrome-history.csv', text: csv }, { now: NOW })
    expect(result.sources).toEqual(['chrome-history-csv'])
    expect(result.history).toEqual([
      {
        url: 'http://router.lan:8080/',
        title: 'Local App',
        visitedAt: Date.UTC(2026, 11, 14, 6, 45, 0),
      },
      {
        url: 'https://docs.example.test/v2',
        title: 'Docs, "v2" Guide',
        visitedAt: Date.UTC(2026, 11, 14, 6, 30, 0),
      },
    ])
    expect(result.skipped.history).toBe(2)
  })

  it('caps large history exports at visitLimit keeping the newest visits', () => {
    const rows = Array.from({ length: visitLimit + 10 }, (_, i) => ({
      url: `https://history.test/${i}`,
      title: `Page ${i}`,
      lastVisitTime: NOW - (visitLimit + 10 - i) * 1000,
    }))
    const parsed = parseChromeHistoryJson({ history: rows }, NOW)
    expect(parsed.history).toHaveLength(visitLimit)
    expect(parsed.history[0]?.url).toBe(`https://history.test/${visitLimit + 9}`)
    expect(parsed.warnings[0]).toContain('10 older entries omitted')
  })
})

describe('Chrome open tabs exports (pinned & grouped)', () => {
  it('parses windows, tabGroups color mapping, pinned homeUrl and strips groups from pinned tabs', () => {
    expect(normalizeBrowserTabGroupColor('cyan')).toBe('blue')
    expect(normalizeBrowserTabGroupColor('pink')).toBe('purple')
    expect(normalizeBrowserTabGroupColor('red')).toBe('orange')
    expect(normalizeBrowserTabGroupColor('green')).toBe('green')

    const chromeTabs = {
      windows: [
        {
          tabGroups: [
            { id: 7, title: 'Sprint', color: 'red' },
            { id: 9, title: 'Design', color: 'pink' },
          ],
          tabs: [
            {
              url: 'https://mail.example.test/inbox',
              title: 'Inbox',
              pinned: true,
              homeUrl: 'https://mail.example.test/',
              groupId: 7,
            },
            {
              url: 'https://linear.example.test/issue/1',
              title: 'Issue 1',
              groupId: 7,
            },
            {
              url: 'http://100.64.0.2:3000/preview',
              title: 'Preview',
              groupId: 9,
            },
            {
              url: 'chrome://newtab',
              title: 'New Tab',
            },
          ],
        },
      ],
    }

    const result = parseChromeTabsJson(chromeTabs)
    expect(result.tabs).toEqual([
      {
        url: 'https://mail.example.test/inbox',
        title: 'Inbox',
        pinned: true,
        homeUrl: 'https://mail.example.test/',
      },
      {
        url: 'https://linear.example.test/issue/1',
        title: 'Issue 1',
        groupName: 'Sprint',
        groupColor: 'orange',
      },
      {
        url: 'http://100.64.0.2:3000/preview',
        title: 'Preview',
        groupName: 'Design',
        groupColor: 'purple',
      },
    ])
    expect(result.skipped).toBe(1)
  })

  it('prioritizes pinned tabs when a tabs export exceeds the 100-tab cap', () => {
    const tabs = [
      ...Array.from({ length: 105 }, (_, i) => ({
        url: `https://tab.test/${i}`,
        title: `Tab ${i}`,
      })),
      { url: 'https://pinned.test/', title: 'Pinned', pinned: true },
    ]
    const parsed = parseChromeTabsJson({ tabs })
    expect(parsed.tabs).toHaveLength(100)
    expect(parsed.tabs[0]).toEqual({
      url: 'https://pinned.test/',
      title: 'Pinned',
      pinned: true,
      homeUrl: 'https://pinned.test/',
    })
    expect(parsed.warnings[0]).toContain('6 additional tabs omitted')
  })
})

describe('Secret, credential, cookie and binary file rejection', () => {
  it.each([
    'Login Data',
    'Login Data-journal',
    'Login Data For Account',
    'Cookies',
    'Network/Cookies',
    'Local State',
    'Preferences',
    'Secure Preferences',
    'Web Data',
    'Chrome Passwords.csv',
    'Google Passwords.csv',
    'logins.json',
    'key4.db',
    'cert9.db',
    'server.pem',
    'secrets.kdbx',
  ])('rejects secret or credential file %s', (name) => {
    expect(() => parseMigrationFile({ name, text: '{}' })).toThrow(
      /login data, passwords, cookies, or browser secret files/i,
    )
  })

  it('rejects renamed Chrome password CSV exports by header inspection', () => {
    const csv = 'name,url,username,password,note\nGitHub,https://github.com,alice,hunter2,'
    expect(() => parseChromeHistoryCsv(csv)).toThrow(/credentials, cookies, or secret/i)
    expect(() => parseMigrationFile({ name: 'export.csv', text: csv })).toThrow(
      /credentials, cookies, or secret/i,
    )
  })

  it('rejects renamed JSON files containing cookies, os_crypt, passwords, or tokens', () => {
    for (const payload of [
      { os_crypt: { encrypted_key: 'RFBBUEk=' } },
      { cookies: [{ name: 'sid', value: 'abc' }] },
      { account_info: [{ email: 'a@b.test' }] },
      { tabs: [{ url: 'https://example.test', access_token: 'tok_123' }] },
    ]) {
      expect(() =>
        parseMigrationFile({ name: 'export.json', text: JSON.stringify(payload) }),
      ).toThrow(/credentials, cookies, or secret/i)
    }
  })

  it('rejects Netscape cookie files even if renamed', () => {
    const cookieTxt = '# Netscape HTTP Cookie File\n.example.com\tTRUE\t/\tFALSE\t0\tsid\t123'
    expect(() => parseMigrationFile({ name: 'notes.txt', text: cookieTxt })).toThrow(
      /login data, passwords, cookies, or browser secret files/i,
    )
  })

  it('rejects raw Chrome SQLite and SNSS binary files with actionable guidance', () => {
    expect(() =>
      parseMigrationFile({ name: 'History', text: 'SQLite format 3\0binary-payload' }),
    ).toThrow(/Raw SQLite database files.*Export history as JSON/i)

    expect(() => parseMigrationFile({ name: 'Session_133500', text: 'SNSS\x01\x00\x00' })).toThrow(
      /Raw Chrome binary session files/i,
    )
  })

  it('fails closed on a multi-file batch if any chosen file is a secret file', () => {
    const validBookmarks = JSON.stringify({
      version: 1,
      roots: {
        bookmark_bar: {
          name: 'Bar',
          type: 'folder',
          children: [{ name: 'Docs', type: 'url', url: 'https://docs.test/' }],
        },
      },
    })
    expect(() =>
      parseMigrationFiles([
        { name: 'Bookmarks', text: validBookmarks },
        { name: 'Login Data', text: 'SQLite format 3\0' },
      ]),
    ).toThrow(/login data, passwords, cookies, or browser secret files/i)
  })
})

describe('Multi-file Chrome import & Dovo migration round-trip', () => {
  it('combines Chrome Bookmarks JSON, history JSON, and tabs JSON selected together', () => {
    const combined = parseMigrationFiles(
      [
        {
          name: 'Bookmarks',
          text: JSON.stringify({
            version: 1,
            roots: {
              bookmark_bar: {
                name: 'Bar',
                type: 'folder',
                children: [{ name: 'Dovo', type: 'url', url: 'http://dovo.lan/' }],
              },
            },
          }),
        },
        {
          name: 'BrowserHistory.json',
          text: JSON.stringify({
            'Browser History': [
              { title: 'API', url: 'http://api.lan/docs', time_usec: (NOW - 5000) * 1000 },
            ],
          }),
        },
        {
          name: 'tabs.json',
          text: JSON.stringify({
            tabs: [
              { url: 'https://chat.test/', title: 'Chat', pinned: true },
              {
                url: 'https://pr.test/1',
                title: 'PR 1',
                groupName: 'Reviews',
                groupColor: 'green',
              },
            ],
          }),
        },
      ],
      { now: NOW },
    )

    expect(combined.sources).toEqual([
      'chrome-bookmarks-json',
      'chrome-history-json',
      'chrome-tabs-json',
    ])
    expect(combined.bookmarks).toHaveLength(1)
    expect(combined.history).toHaveLength(1)
    expect(combined.tabs).toHaveLength(2)
  })

  it('exports only the target regular profile and round-trips bookmarks, history, pins and groups into another profile', () => {
    const bookmarks: BrowserTab[] = [
      {
        id: 'b1',
        kind: 'web',
        profileId: 'work',
        url: 'http://vpn.local/docs',
        title: 'VPN Docs',
        folder: 'Work/Infra',
      },
      {
        id: 'b-other-profile',
        kind: 'web',
        profileId: 'personal',
        url: 'https://personal.test/',
        title: 'Personal',
      },
      {
        id: 'b-file',
        kind: 'web',
        profileId: 'work',
        url: 'file:///tmp/secret.pdf',
        title: 'Local PDF',
      },
    ]
    const visits: BrowserTab[] = [
      {
        id: 'v1',
        kind: 'web',
        profileId: 'work',
        url: 'https://docs.example.test/api',
        title: 'API Docs',
        visitedAt: NOW - 20_000,
      },
      {
        id: 'v-other',
        kind: 'remote',
        runtimeId: 'mac-studio',
        profileId: 'personal',
        url: 'https://other.test/',
        title: 'Other',
        visitedAt: NOW - 5_000,
      },
    ]
    const openTabs: BrowserTab[] = [
      {
        id: 't-pin',
        kind: 'web',
        profileId: 'work',
        url: 'https://mail.example.test/thread/1',
        title: 'Mail',
        pinned: true,
        homeUrl: 'https://mail.example.test/',
        nativeKey: 'secret-native-key',
        thread: { id: 'thread-1', runtimeId: null },
      },
      {
        id: 't-group',
        kind: 'web',
        profileId: 'work',
        url: 'http://localhost:3000/app',
        title: 'Dev App',
        groupName: 'Frontend',
        groupColor: 'purple',
      },
      {
        id: 't-preview',
        kind: 'web',
        profileId: 'work',
        url: 'https://preview.test/',
        title: 'Preview',
        previewOf: 't-group',
      },
    ]

    expect(() =>
      buildDovoMigrationBundle({
        bookmarks,
        visits,
        tabs: openTabs,
        target: privateTarget,
      }),
    ).toThrow(/regular browser profile/i)

    const bundle = buildDovoMigrationBundle({
      bookmarks,
      visits,
      tabs: openTabs,
      target: localTarget,
      profileName: 'Work',
      exportedAt: new Date(NOW).toISOString(),
    })

    expect(bundle).toEqual({
      format: DOVO_MIGRATION_FORMAT,
      version: DOVO_MIGRATION_VERSION,
      exportedAt: new Date(NOW).toISOString(),
      source: { profileName: 'Work' },
      bookmarks: [{ url: 'http://vpn.local/docs', title: 'VPN Docs', folder: 'Work/Infra' }],
      history: [
        { url: 'https://docs.example.test/api', title: 'API Docs', visitedAt: NOW - 20_000 },
      ],
      tabs: [
        {
          url: 'https://mail.example.test/thread/1',
          title: 'Mail',
          pinned: true,
          homeUrl: 'https://mail.example.test/',
        },
        {
          url: 'http://localhost:3000/app',
          title: 'Dev App',
          groupName: 'Frontend',
          groupColor: 'purple',
        },
      ],
    })

    const serialized = serializeDovoMigrationBundle(bundle)
    expect(serialized).not.toContain('secret-native-key')
    expect(serialized).not.toContain('thread-1')
    expect(serialized).not.toContain('personal.test')
    expect(serialized).not.toContain('preview.test')
    expect(serialized).not.toContain('secret.pdf')

    const reimported = parseMigrationFile(
      { name: 'dovo-browser-migration.json', text: serialized },
      { now: NOW },
    )
    expect(reimported.sources).toEqual(['dovo-migration'])

    const mergedBookmarks = mergeBookmarks([], reimported.bookmarks, remoteTarget)
    expect(mergedBookmarks).toEqual([
      expect.objectContaining({
        url: 'http://vpn.local/docs',
        title: 'VPN Docs',
        folder: 'Work/Infra',
        kind: 'remote',
        runtimeId: 'mac-studio',
        profileId: 'personal',
      }),
    ])

    const mergedHistory = mergeBrowserHistory(visits, reimported.history, remoteTarget, NOW)
    expect(mergedHistory.added).toBe(1)
    expect(mergedHistory.visits).toHaveLength(3)
    expect(mergedHistory.visits.find((v) => v.profileId === 'work')?.id).toBe('v1')
    expect(
      mergedHistory.visits.find(
        (v) => v.url === 'https://docs.example.test/api' && v.kind === 'remote',
      ),
    ).toMatchObject({
      runtimeId: 'mac-studio',
      profileId: 'personal',
      visitedAt: NOW - 20_000,
    })

    // Re-importing the same history is idempotent.
    const repeatHistory = mergeBrowserHistory(
      mergedHistory.visits,
      reimported.history,
      remoteTarget,
      NOW + 1000,
    )
    expect(repeatHistory.added).toBe(0)
    expect(repeatHistory.skippedDuplicates).toBe(1)

    const restoredTabs = restoredLinkTabs([], reimported.tabs, remoteTarget, NOW)
    expect(restoredTabs).toEqual([
      {
        id: expect.any(String),
        url: 'https://mail.example.test/thread/1',
        title: 'Mail',
        profileId: 'personal',
        kind: 'remote',
        runtimeId: 'mac-studio',
        lastActiveAt: NOW,
        pinned: true,
        homeUrl: 'https://mail.example.test/',
      },
      {
        id: expect.any(String),
        url: 'http://localhost:3000/app',
        title: 'Dev App',
        profileId: 'personal',
        kind: 'remote',
        runtimeId: 'mac-studio',
        lastActiveAt: NOW,
        groupName: 'Frontend',
        groupColor: 'purple',
      },
    ])
    expect(restoredTabs[0]?.id).not.toBe('t-pin')
    expect(restoredTabs[0]).not.toHaveProperty('thread')
    expect(restoredTabs[0]).not.toHaveProperty('nativeKey')

    // Re-opening the same tabs skips duplicates.
    expect(restoredLinkTabs(restoredTabs, reimported.tabs, remoteTarget, NOW + 1000)).toEqual([])
  })

  it('rejects unsupported Dovo migration bundle versions', () => {
    expect(() =>
      parseMigrationFile({
        name: 'future.json',
        text: JSON.stringify({
          format: DOVO_MIGRATION_FORMAT,
          version: 99,
          bookmarks: [],
          history: [],
          tabs: [],
        }),
      }),
    ).toThrow(/Unsupported Dovo migration version/i)
  })
})

describe('History merge capacity & file reader guards', () => {
  it('never evicts existing visits when importing history near visitLimit and rejects private profiles', () => {
    const existing: BrowserTab[] = Array.from({ length: visitLimit - 2 }, (_, i) => ({
      id: `existing-${i}`,
      kind: 'web',
      profileId: 'other',
      url: `https://existing.test/${i}`,
      title: `Existing ${i}`,
      visitedAt: NOW - 1_000_000 - i,
    }))
    const incoming = [
      { url: 'https://new.test/1', title: 'New 1', visitedAt: NOW - 10 },
      { url: 'https://new.test/2', title: 'New 2', visitedAt: NOW - 20 },
      { url: 'https://new.test/3', title: 'New 3', visitedAt: NOW - 30 },
    ]
    const merged = mergeBrowserHistory(existing, incoming, localTarget, NOW)
    expect(merged.visits).toHaveLength(visitLimit)
    expect(merged.added).toBe(2)
    expect(merged.truncated).toBe(1)
    expect(merged.visits.filter((v) => v.profileId === 'other')).toHaveLength(visitLimit - 2)
    expect(merged.visits[0]?.url).toBe('https://new.test/1')
    expect(merged.visits[1]?.url).toBe('https://new.test/2')

    expect(() => mergeBrowserHistory([], incoming, privateTarget, NOW)).toThrow(
      /regular browser profile/i,
    )
  })

  it('sanitizes unsafe homeUrl and overly long groupName in restoredLinkTabs', () => {
    const longName = 'G'.repeat(80)
    const tabs = restoredLinkTabs(
      [],
      [
        {
          url: 'https://pin.test/page',
          title: 'Pin',
          pinned: true,
          homeUrl: 'javascript:alert(1)',
          groupName: 'ShouldNotApply',
        },
        {
          url: 'https://group.test/page',
          title: 'Grouped',
          groupName: longName,
          groupColor: 'green',
        },
      ],
      localTarget,
      NOW,
    )
    expect(tabs[0]).toMatchObject({
      pinned: true,
      homeUrl: 'https://pin.test/page',
    })
    expect(tabs[0]?.groupName).toBeUndefined()
    expect(tabs[1]).toMatchObject({
      groupName: 'G'.repeat(60),
      groupColor: 'green',
    })
  })

  it('rejects secret files and oversized HTML files in readChosenMigrationFiles before parsing', async () => {
    const secretFile = new File(['{}'], 'Login Data', { type: 'application/octet-stream' })
    await expect(readChosenMigrationFiles([secretFile])).rejects.toThrow(
      /login data, passwords, cookies, or browser secret files/i,
    )

    const hugeHtml = new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'bookmarks.html', {
      type: 'text/html',
    })
    await expect(readChosenMigrationFiles([hugeHtml])).rejects.toThrow(/up to 5 MB/i)

    const validJson = new File(
      [
        JSON.stringify({
          version: 1,
          roots: {
            bookmark_bar: {
              name: 'Bar',
              type: 'folder',
              children: [{ name: 'Home', type: 'url', url: 'https://home.test/' }],
            },
          },
        }),
      ],
      'Bookmarks',
      { type: '' },
    )
    const parsed = await readChosenMigrationFiles([validJson])
    expect(parsed.bookmarks).toEqual([{ url: 'https://home.test/', title: 'Home', folder: 'Bar' }])
  })

  it('routes Netscape Bookmark HTML exports through parseHtml and records bookmark-html source', () => {
    const html =
      '<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><p><DT><A HREF="http://lan.test/">LAN</A></DL>'
    const parsed = parseMigrationFile(
      { name: 'bookmarks.html', text: html },
      {
        parseHtml: () => ({
          links: [{ url: 'http://lan.test/', title: 'LAN', folder: 'Projects' }],
          skipped: 2,
        }),
      },
    )
    expect(parsed).toEqual({
      sources: ['bookmark-html'],
      bookmarks: [{ url: 'http://lan.test/', title: 'LAN', folder: 'Projects' }],
      history: [],
      tabs: [],
      skipped: { bookmarks: 2, history: 0, tabs: 0 },
      warnings: [],
    })
  })
})
