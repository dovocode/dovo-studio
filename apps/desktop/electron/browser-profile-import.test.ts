import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { mkdir, mkdtemp, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import type { OpenDialogOptions, OpenDialogReturnValue } from 'electron'

const electronMock = vi.hoisted(() => ({
  showOpenDialog:
    vi.fn<(window: unknown, options: OpenDialogOptions) => Promise<OpenDialogReturnValue>>(),
}))

vi.mock('electron', () => ({
  dialog: {
    showOpenDialog: electronMock.showOpenDialog,
  },
}))

import {
  classifyChromeProfileFilePath,
  importChromeProfileFiles,
  parseChromeSnssBuffer,
  pickAndImportChromeProfileFiles,
} from './browser-profile-import'
import {
  importChromeHistorySqliteFile,
  parseChromeSqliteTimestamp,
} from './browser-profile-import-sqlite'
import { mapChromeTabGroupColorId } from './browser-profile-import-snss'

const NOW = Date.UTC(2026, 11, 14, 7, 30, 0)
const WEBKIT_OFFSET_USEC = 11_644_473_600_000_000n

function toWebkitUsec(unixMs: number): bigint {
  return BigInt(unixMs) * 1000n + WEBKIT_OFFSET_USEC
}

function align4(length: number): number {
  return (length + 3) & ~3
}

/** Build a Chromium `base::Pickle` payload (4-byte payload_size header + 4-byte aligned fields). */
class PickleBuilder {
  private readonly chunks: Buffer[] = []

  writeInt32(value: number): this {
    const buf = Buffer.alloc(4)
    buf.writeInt32LE(value, 0)
    this.chunks.push(buf)
    return this
  }

  writeUint32(value: number): this {
    const buf = Buffer.alloc(4)
    buf.writeUInt32LE(value >>> 0, 0)
    this.chunks.push(buf)
    return this
  }

  writeUint64(value: bigint): this {
    const buf = Buffer.alloc(8)
    buf.writeBigUInt64LE(value, 0)
    this.chunks.push(buf)
    return this
  }

  writeString(value: string): this {
    const encoded = Buffer.from(value, 'utf8')
    const padded = Buffer.alloc(4 + align4(encoded.byteLength))
    padded.writeUInt32LE(encoded.byteLength, 0)
    encoded.copy(padded, 4)
    this.chunks.push(padded)
    return this
  }

  writeString16(value: string): this {
    const encoded = Buffer.from(value, 'utf16le')
    const padded = Buffer.alloc(4 + align4(encoded.byteLength))
    padded.writeUInt32LE(value.length, 0)
    encoded.copy(padded, 4)
    this.chunks.push(padded)
    return this
  }

  build(): Buffer {
    const body = Buffer.concat(this.chunks)
    const header = Buffer.alloc(4)
    header.writeUInt32LE(body.byteLength, 0)
    return Buffer.concat([header, body])
  }
}

function snssCommand(id: number, payload: Buffer): Buffer {
  const size = 1 + payload.byteLength
  const header = Buffer.alloc(3)
  header.writeUInt16LE(size, 0)
  header.writeUInt8(id, 2)
  return Buffer.concat([header, payload])
}

function snssFile(commands: readonly Buffer[], version = 1): Buffer {
  const header = Buffer.alloc(8)
  header.write('SNSS', 0, 'ascii')
  header.writeUInt32LE(version, 4)
  return Buffer.concat([header, ...commands])
}

function int32Pair(a: number, b: number): Buffer {
  const buf = Buffer.alloc(8)
  buf.writeInt32LE(a, 0)
  buf.writeInt32LE(b, 4)
  return buf
}

function pinnedPayload(tabId: number, pinned: boolean): Buffer {
  const buf = Buffer.alloc(8)
  buf.writeInt32LE(tabId, 0)
  buf.writeUInt8(pinned ? 1 : 0, 4)
  return buf
}

function closedPayload(id: number): Buffer {
  const buf = Buffer.alloc(16)
  buf.writeInt32LE(id, 0)
  buf.writeBigInt64LE(toWebkitUsec(NOW), 8)
  return buf
}

function tabGroupStruct64(tabId: number, high: bigint, low: bigint, hasGroup: boolean): Buffer {
  const buf = Buffer.alloc(32)
  buf.writeInt32LE(tabId, 0)
  buf.writeBigUInt64LE(high, 8)
  buf.writeBigUInt64LE(low, 16)
  buf.writeUInt8(hasGroup ? 1 : 0, 24)
  return buf
}

function navigationPickle({
  tabId,
  index,
  url,
  title,
  encodedPageState = '',
  referrer = '',
}: {
  tabId: number
  index: number
  url: string
  title: string
  encodedPageState?: string
  referrer?: string
}): Buffer {
  const builder = new PickleBuilder()
    .writeInt32(tabId)
    .writeInt32(index)
    .writeString(url)
    .writeString16(title)
    .writeString(encodedPageState)
    .writeInt32(0) // transition_type
    .writeInt32(1) // type_mask = HAS_POST_DATA
    .writeString(referrer)
  return builder.build()
}

let tempDir = ''
let snapshotTempRoot = ''

beforeEach(async () => {
  electronMock.showOpenDialog.mockReset()
  tempDir = await mkdtemp(join(tmpdir(), 'dovo-chrome-import-test-'))
  snapshotTempRoot = await mkdtemp(join(tmpdir(), 'dovo-chrome-snap-root-'))
})

afterEach(async () => {
  await rm(tempDir, { recursive: true, force: true })
  await rm(snapshotTempRoot, { recursive: true, force: true })
})

describe('Chrome profile filename allowlist and fail-closed validation', () => {
  it('accepts only Chrome History SQLite and Sessions/Session_* or Tabs_* file names', () => {
    expect(classifyChromeProfileFilePath('/profiles/Default/History')).toBe('chrome-history-sqlite')
    expect(classifyChromeProfileFilePath('C:\\Users\\demo\\Default\\History.sqlite')).toBe(
      'chrome-history-sqlite',
    )
    expect(classifyChromeProfileFilePath('/tmp/copy/history.db')).toBe('chrome-history-sqlite')
    expect(
      classifyChromeProfileFilePath('/profiles/Default/Sessions/Session_13374215984123456'),
    ).toBe('chrome-session-snss')
    expect(classifyChromeProfileFilePath('/profiles/Default/Sessions/Tabs_13374215984123456')).toBe(
      'chrome-tabs-snss',
    )
    expect(classifyChromeProfileFilePath('/profiles/Default/Current Session')).toBe(
      'chrome-session-snss',
    )
    expect(classifyChromeProfileFilePath('/profiles/Default/Last Tabs')).toBe('chrome-tabs-snss')
  })

  it('rejects credential, cookie, secret, sidecar, and arbitrary browser files', () => {
    const secretPaths = [
      '/profiles/Default/Login Data',
      '/profiles/Default/Login Data For Account',
      '/profiles/Default/Cookies',
      '/profiles/Default/Network/Cookies',
      '/profiles/Default/Web Data',
      '/profiles/Local State',
      '/profiles/Default/Preferences',
      '/profiles/Default/Secure Preferences',
      '/profiles/Default/Trust Tokens',
      '/profiles/Default/Local Storage/History',
      '/profiles/Default/Session Storage/Session_12345',
      '/profiles/Default/IndexedDB/History',
      '/profiles/Default/key4.db',
      '/profiles/Default/passwords.sqlite',
      '/profiles/Default/000001.ldb',
      '/profiles/Default/cert.pem',
    ]
    for (const filePath of secretPaths) {
      expect(() => classifyChromeProfileFilePath(filePath)).toThrow(
        /login data, passwords, cookies, or browser secret files/i,
      )
    }

    for (const sidecar of ['History-wal', 'History-shm', 'History-journal']) {
      expect(() => classifyChromeProfileFilePath(`/profiles/Default/${sidecar}`)).toThrow(
        /journal or WAL sidecar/i,
      )
    }

    for (const disallowed of [
      '/profiles/Default/Bookmarks',
      '/profiles/Default/Top Sites',
      '/profiles/Default/Favicons',
      '/profiles/Default/Session_notdigits',
      '/profiles/Default/Tabs_',
      '/profiles/Default/random.sqlite',
      '/profiles/Default/notes.txt',
    ]) {
      expect(() => classifyChromeProfileFilePath(disallowed)).toThrow(
        /Chrome History \(SQLite\) or Sessions\/Session_\* or Tabs_\*/i,
      )
    }
  })

  it('fails closed for the entire batch if any selected file is blocked', async () => {
    const historyPath = join(tempDir, 'History')
    const db = new DatabaseSync(historyPath)
    db.exec(
      'CREATE TABLE urls (id INTEGER PRIMARY KEY, url TEXT, title TEXT, last_visit_time INTEGER, hidden INTEGER DEFAULT 0);',
    )
    db.prepare('INSERT INTO urls VALUES (1, ?, ?, ?, 0)').run(
      'https://example.test/',
      'Example',
      toWebkitUsec(NOW - 60_000),
    )
    db.close()

    const loginDataPath = join(tempDir, 'Login Data')
    await writeFile(loginDataPath, 'secret')

    await expect(importChromeProfileFiles([historyPath, loginDataPath])).rejects.toThrow(
      /login data, passwords, cookies, or browser secret files/i,
    )
  })
})

describe('Chrome History SQLite safe read-only snapshot import', () => {
  it('imports public HTTP and HTTPS history with BigInt WebKit timestamps, excludes hidden/unsafe URLs, and never reads other tables', async () => {
    const historyPath = join(tempDir, 'History')
    const db = new DatabaseSync(historyPath)
    db.exec(`
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
      CREATE TABLE urls (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        url LONGVARCHAR,
        title LONGVARCHAR,
        visit_count INTEGER DEFAULT 0 NOT NULL,
        typed_count INTEGER DEFAULT 0 NOT NULL,
        last_visit_time INTEGER NOT NULL,
        hidden INTEGER DEFAULT 0 NOT NULL
      );
      CREATE TABLE downloads (id INTEGER PRIMARY KEY, current_path TEXT, tab_url TEXT);
      CREATE TABLE keyword_search_terms (keyword_id INTEGER, url_id INTEGER, term TEXT);
      CREATE TABLE content_annotations (visit_id INTEGER, search_normalized_url TEXT);
    `)
    db.prepare('INSERT INTO meta VALUES (?, ?)').run('version', 'SENTINEL_META_SECRET')
    db.prepare('INSERT INTO downloads VALUES (1, ?, ?)').run(
      '/Users/private/secret-tax-return.pdf',
      'https://private.download.test/file',
    )
    db.prepare('INSERT INTO keyword_search_terms VALUES (1, 1, ?)').run(
      'SENTINEL_PRIVATE_SEARCH_TERM',
    )
    db.prepare('INSERT INTO content_annotations VALUES (1, ?)').run('SENTINEL_ANNOTATION_TOKEN')

    const insertUrl = db.prepare(
      'INSERT INTO urls (url, title, visit_count, typed_count, last_visit_time, hidden) VALUES (?, ?, 1, 0, ?, ?)',
    )
    insertUrl.run(
      'http://100.64.0.10:3000/dashboard',
      'LAN Dashboard',
      toWebkitUsec(NOW - 5_000),
      0,
    )
    insertUrl.run(
      'https://docs.example.test/guide',
      'Older Guide Title',
      toWebkitUsec(NOW - 30_000),
      0,
    )
    insertUrl.run('https://docs.example.test/guide', 'Updated Guide', toWebkitUsec(NOW - 10_000), 0)
    insertUrl.run(
      'https://hidden.example.test/subframe',
      'Hidden Subframe',
      toWebkitUsec(NOW - 2_000),
      1,
    )
    insertUrl.run('chrome://settings/passwords', 'Chrome Passwords', toWebkitUsec(NOW - 1_000), 0)
    insertUrl.run('chrome-extension://abcdef/popup.html', 'Extension', toWebkitUsec(NOW - 1_000), 0)
    insertUrl.run('file:///Users/alice/secrets.txt', 'Local File', toWebkitUsec(NOW - 1_000), 0)
    insertUrl.run(
      'https://alice:hunter2@auth.example.test/token',
      'Creds URL',
      toWebkitUsec(NOW - 1_000),
      0,
    )
    insertUrl.run('javascript:alert(1)', 'XSS', toWebkitUsec(NOW - 1_000), 0)
    db.close()

    const beforeStat = await stat(historyPath)
    const beforeFiles = await readdir(tempDir)

    const result = await importChromeHistorySqliteFile(historyPath, {
      now: NOW,
      tempRoot: snapshotTempRoot,
    })

    expect(result.history).toEqual([
      {
        url: 'http://100.64.0.10:3000/dashboard',
        title: 'LAN Dashboard',
        visitedAt: NOW - 5_000,
      },
      {
        url: 'https://docs.example.test/guide',
        title: 'Updated Guide',
        visitedAt: NOW - 10_000,
      },
    ])
    expect(result.skipped).toBe(5)
    expect(result.warnings).toEqual([])

    const serialized = JSON.stringify(result)
    expect(serialized).not.toContain('SENTINEL_META_SECRET')
    expect(serialized).not.toContain('secret-tax-return.pdf')
    expect(serialized).not.toContain('SENTINEL_PRIVATE_SEARCH_TERM')
    expect(serialized).not.toContain('SENTINEL_ANNOTATION_TOKEN')
    expect(serialized).not.toContain('hunter2')
    expect(serialized).not.toContain('hidden.example.test')

    // Source file and directory must stay untouched, and temp snapshot must be cleaned up.
    const afterStat = await stat(historyPath)
    expect(afterStat.mtimeMs).toBe(beforeStat.mtimeMs)
    expect(afterStat.size).toBe(beforeStat.size)
    expect(await readdir(tempDir)).toEqual(beforeFiles)
    expect(await readdir(snapshotTempRoot)).toEqual([])
  })

  it('safely snapshots a WAL-mode History database without creating sidecar files in the source folder', async () => {
    const historyPath = join(tempDir, 'History')
    const db = new DatabaseSync(historyPath)
    db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE urls (id INTEGER PRIMARY KEY, url TEXT, title TEXT, last_visit_time INTEGER, hidden INTEGER DEFAULT 0);
    `)
    db.prepare('INSERT INTO urls VALUES (1, ?, ?, ?, 0)').run(
      'https://wal.example.test/',
      'WAL Page',
      toWebkitUsec(NOW - 1_000),
    )
    db.exec('PRAGMA wal_checkpoint(TRUNCATE);')
    db.close()

    // Remove WAL/SHM sidecars so only the main History file (still with WAL header bytes) remains.
    await rm(`${historyPath}-wal`, { force: true })
    await rm(`${historyPath}-shm`, { force: true })

    const result = await importChromeHistorySqliteFile(historyPath, {
      now: NOW,
      tempRoot: snapshotTempRoot,
    })

    expect(result.history).toEqual([
      {
        url: 'https://wal.example.test/',
        title: 'WAL Page',
        visitedAt: NOW - 1_000,
      },
    ])
    expect(await readdir(tempDir)).toEqual(['History'])
    expect(await readdir(snapshotTempRoot)).toEqual([])
  })

  it('rejects disguised credential, cookie, or autofill SQLite databases even when renamed to History', async () => {
    for (const secretTable of ['logins', 'cookies', 'credit_cards', 'autofill', 'token_service']) {
      const disguisedPath = join(tempDir, `case-${secretTable}`)
      await mkdir(disguisedPath, { recursive: true })
      const dbPath = join(disguisedPath, 'History')
      const db = new DatabaseSync(dbPath)
      db.exec(`
        CREATE TABLE urls (id INTEGER PRIMARY KEY, url TEXT, title TEXT, last_visit_time INTEGER);
        CREATE TABLE ${secretTable} (id INTEGER PRIMARY KEY, secret TEXT);
      `)
      db.close()

      await expect(
        importChromeHistorySqliteFile(dbPath, { tempRoot: snapshotTempRoot }),
      ).rejects.toThrow(/credentials, cookies, or secret browser data/i)
    }
    expect(await readdir(snapshotTempRoot)).toEqual([])
  })

  it('rejects a malicious SQLite file where urls is a VIEW instead of a base table', async () => {
    const historyPath = join(tempDir, 'History')
    const db = new DatabaseSync(historyPath)
    db.exec(`
      CREATE TABLE decoy (u TEXT, t TEXT, ts INTEGER);
      CREATE VIEW urls AS SELECT u AS url, t AS title, ts AS last_visit_time FROM decoy;
    `)
    db.close()

    await expect(
      importChromeHistorySqliteFile(historyPath, { tempRoot: snapshotTempRoot }),
    ).rejects.toThrow(/does not contain a Chrome History urls table/i)
  })

  it('rejects symlinks, non-SQLite files, corrupted databases, and oversized History files', async () => {
    // Non-SQLite file
    const fakePath = join(tempDir, 'History')
    await writeFile(fakePath, 'not a sqlite file at all '.repeat(10))
    await expect(
      importChromeHistorySqliteFile(fakePath, { tempRoot: snapshotTempRoot }),
    ).rejects.toThrow(/not a valid SQLite database/i)

    // Corrupted SQLite file (valid header magic, garbage pages)
    const corruptBuf = Buffer.alloc(4096)
    corruptBuf.write('SQLite format 3\0', 0, 'ascii')
    corruptBuf.fill(0xff, 16)
    await writeFile(fakePath, corruptBuf)
    await expect(
      importChromeHistorySqliteFile(fakePath, { tempRoot: snapshotTempRoot }),
    ).rejects.toThrow(/corrupted|SQLite/i)

    // Symlink named History pointing to a target file
    const targetPath = join(tempDir, 'real-target')
    await writeFile(targetPath, corruptBuf)
    const symlinkDir = join(tempDir, 'sym')
    await mkdir(symlinkDir, { recursive: true })
    const symlinkPath = join(symlinkDir, 'History')
    await symlink(targetPath, symlinkPath)
    await expect(
      importChromeHistorySqliteFile(symlinkPath, { tempRoot: snapshotTempRoot }),
    ).rejects.toThrow(/symlinks and folders are not allowed/i)

    // Oversized file
    await expect(
      importChromeHistorySqliteFile(fakePath, {
        maxBytes: 1024,
        tempRoot: snapshotTempRoot,
      }),
    ).rejects.toThrow(/up to 1 MB/i)

    expect(await readdir(snapshotTempRoot)).toEqual([])
  })

  it('enforces historyLimit and maxRowsScanned keeping the most recent visits', async () => {
    const historyPath = join(tempDir, 'History')
    const db = new DatabaseSync(historyPath)
    db.exec(
      'CREATE TABLE urls (id INTEGER PRIMARY KEY, url TEXT, title TEXT, last_visit_time INTEGER, hidden INTEGER DEFAULT 0);',
    )
    const insert = db.prepare('INSERT INTO urls VALUES (?, ?, ?, ?, 0)')
    for (let i = 1; i <= 12; i++) {
      insert.run(
        i,
        `https://page.example.test/${i}`,
        `Page ${i}`,
        toWebkitUsec(NOW - (20 - i) * 1000),
      )
    }
    db.close()

    const capped = await importChromeHistorySqliteFile(historyPath, {
      now: NOW,
      historyLimit: 5,
      tempRoot: snapshotTempRoot,
    })
    expect(capped.history).toHaveLength(5)
    expect(capped.history[0]?.url).toBe('https://page.example.test/12')
    expect(capped.history[4]?.url).toBe('https://page.example.test/8')
    expect(capped.warnings[0]).toContain('5 most recent unique history visits')
    expect(capped.warnings[0]).toContain('7 older entries omitted')

    const scanCapped = await importChromeHistorySqliteFile(historyPath, {
      now: NOW,
      historyLimit: 50,
      maxRowsScanned: 6,
      tempRoot: snapshotTempRoot,
    })
    expect(scanCapped.history).toHaveLength(6)
    expect(scanCapped.history[0]?.url).toBe('https://page.example.test/12')
    expect(scanCapped.warnings[0]).toContain('Scanned the 6 most recent Chrome history rows')
  })

  it('parses WebKit microsecond BigInt timestamps accurately without precision loss', () => {
    const exactMs = Date.UTC(2026, 5, 1, 12, 34, 56, 789)
    expect(parseChromeSqliteTimestamp(toWebkitUsec(exactMs), NOW)).toBe(exactMs)
    expect(parseChromeSqliteTimestamp(0n, NOW)).toBeUndefined()
    expect(parseChromeSqliteTimestamp(-1n, NOW)).toBeUndefined()
  })
})

describe('Chrome SNSS Session_* and Tabs_* binary import', () => {
  it('parses Session_* open tabs, selected nav index, pruning, pinned state, tab groups, and never leaks form/POST/token state', () => {
    const groupHigh = 0x1122334455667788n
    const groupLow = 0x99aabbccddeeff00n
    const group2High = 0x0102030405060708n
    const group2Low = 0x1020304050607080n

    const commands: Buffer[] = [
      // Window 10 (normal)
      snssCommand(9, int32Pair(10, 0)),
      // Window 20 (closed)
      snssCommand(9, int32Pair(20, 0)),
      // Window 30 (devtools -> excluded)
      snssCommand(9, int32Pair(30, 3)),

      // Group metadata (kCommandSetTabGroupMetadata2 = 27)
      snssCommand(
        27,
        new PickleBuilder()
          .writeUint64(groupHigh)
          .writeUint64(groupLow)
          .writeString16('Work')
          .writeUint32(4) // kGreen -> green
          .writeInt32(0) // collapsed = false
          .build(),
      ),
      snssCommand(
        27,
        new PickleBuilder()
          .writeUint64(group2High)
          .writeUint64(group2Low)
          .writeString16('Research')
          .writeUint32(5) // kPink -> purple
          .writeInt32(0)
          .build(),
      ),

      // Tab 1: unpinned, grouped (Pickle format SetTabGroup), back/forward stack with selected index = 1
      snssCommand(0, int32Pair(10, 1)),
      snssCommand(2, int32Pair(1, 1)),
      snssCommand(
        6,
        navigationPickle({
          tabId: 1,
          index: 0,
          url: 'https://first.example.test/login',
          title: 'Login Page',
          encodedPageState: 'FORM_PASSWORD=SuperSecret123&POST_BODY=credit_card_4111',
          referrer: 'https://sso.secret.test/?access_token=tok_secret_referrer',
        }),
      ),
      snssCommand(
        6,
        navigationPickle({
          tabId: 1,
          index: 1,
          url: 'https://work.example.test/board',
          title: 'Sprint Board',
          encodedPageState:
            'FORM_STATE_SECRET_FIELD=private_draft_body;FILE_UPLOAD=/Users/me/private.pem;COOKIE=sid=abc',
        }),
      ),
      snssCommand(
        6,
        navigationPickle({
          tabId: 1,
          index: 2,
          url: 'https://forward.example.test/should-not-win',
          title: 'Forward Entry',
        }),
      ),
      snssCommand(7, int32Pair(1, 1)), // selected nav index = 1 -> Sprint Board
      snssCommand(
        25,
        new PickleBuilder().writeInt32(1).writeUint64(groupHigh).writeUint64(groupLow).build(),
      ),
      // Extra/UA commands containing secrets that must be ignored completely
      snssCommand(
        13,
        new PickleBuilder().writeInt32(1).writeString('UA_OVERRIDE_SECRET_TOKEN').build(),
      ),

      // Tab 2: pinned HTTP LAN app (should sort ahead of unpinned tabs, no group metadata)
      snssCommand(0, int32Pair(10, 2)),
      snssCommand(2, int32Pair(2, 2)),
      snssCommand(
        6,
        navigationPickle({
          tabId: 2,
          index: 0,
          url: 'http://192.168.1.50:8080/status',
          title: 'Home Lab',
          encodedPageState: 'POST_PAYLOAD_NEVER_EXPOSE=bearer_xyz',
        }),
      ),
      snssCommand(12, pinnedPayload(2, true)),

      // Tab 3: grouped using 64-bit struct SetTabGroup + navigation pruned from front
      snssCommand(0, int32Pair(10, 3)),
      snssCommand(2, int32Pair(3, 0)),
      snssCommand(
        6,
        navigationPickle({
          tabId: 3,
          index: 0,
          url: 'https://pruned.example.test/old',
          title: 'Pruned',
        }),
      ),
      snssCommand(
        6,
        navigationPickle({
          tabId: 3,
          index: 1,
          url: 'https://research.example.test/paper',
          title: 'Research Paper',
        }),
      ),
      snssCommand(7, int32Pair(3, 1)),
      snssCommand(11, int32Pair(3, 1)), // prune 1 from front -> index 1 becomes 0, selected becomes 0
      snssCommand(25, tabGroupStruct64(3, group2High, group2Low, true)),

      // Tab 4: closed tab -> excluded
      snssCommand(0, int32Pair(10, 4)),
      snssCommand(
        6,
        navigationPickle({
          tabId: 4,
          index: 0,
          url: 'https://closed-tab.example.test/',
          title: 'Closed Tab',
        }),
      ),
      snssCommand(16, closedPayload(4)),

      // Tab 5: tab in closed window -> excluded
      snssCommand(0, int32Pair(20, 5)),
      snssCommand(
        6,
        navigationPickle({
          tabId: 5,
          index: 0,
          url: 'https://closed-window.example.test/',
          title: 'Closed Window Tab',
        }),
      ),
      snssCommand(17, closedPayload(20)),

      // Tab 6: tab in DevTools window -> excluded
      snssCommand(0, int32Pair(30, 6)),
      snssCommand(
        6,
        navigationPickle({
          tabId: 6,
          index: 0,
          url: 'https://devtools.example.test/',
          title: 'DevTools',
        }),
      ),

      // Tab 7: non-web chrome:// URL -> skipped
      snssCommand(0, int32Pair(10, 7)),
      snssCommand(
        6,
        navigationPickle({
          tabId: 7,
          index: 0,
          url: 'chrome://extensions/',
          title: 'Extensions',
        }),
      ),

      // Tab 8: URL with embedded credentials -> skipped
      snssCommand(0, int32Pair(10, 8)),
      snssCommand(
        6,
        navigationPickle({
          tabId: 8,
          index: 0,
          url: 'https://user:topsecret@private.example.test/',
          title: 'Creds Tab',
        }),
      ),
    ]

    const result = parseChromeSnssBuffer(snssFile(commands), 'session')
    expect(result.tabs).toEqual([
      {
        url: 'http://192.168.1.50:8080/status',
        title: 'Home Lab',
        pinned: true,
        homeUrl: 'http://192.168.1.50:8080/status',
      },
      {
        url: 'https://research.example.test/paper',
        title: 'Research Paper',
        groupName: 'Research',
        groupColor: 'purple',
      },
      {
        url: 'https://work.example.test/board',
        title: 'Sprint Board',
        groupName: 'Work',
        groupColor: 'green',
      },
    ])
    expect(result.skipped).toBe(2)
    expect(result.warnings).toEqual([])

    const serialized = JSON.stringify(result)
    for (const forbidden of [
      'SuperSecret123',
      'credit_card_4111',
      'tok_secret_referrer',
      'FORM_STATE_SECRET_FIELD',
      'private_draft_body',
      'private.pem',
      'sid=abc',
      'bearer_xyz',
      'UA_OVERRIDE_SECRET_TOKEN',
      'topsecret',
      'closed-tab.example.test',
      'closed-window.example.test',
      'devtools.example.test',
    ]) {
      expect(serialized).not.toContain(forbidden)
    }
  })

  it('parses Tabs_* restorable tabs, excludes restored entries, and preserves pinned and group metadata', () => {
    const commands: Buffer[] = [
      // Tab 101: recently closed, grouped, selected index = 0
      snssCommand(4, int32Pair(101, 0)),
      snssCommand(
        1,
        navigationPickle({
          tabId: 101,
          index: 0,
          url: 'https://closed-one.example.test/article',
          title: 'Article One',
          encodedPageState: 'SENSITIVE_FORM_DRAFT=do_not_leak',
        }),
      ),
      snssCommand(
        10,
        new PickleBuilder()
          .writeUint64(0x1n)
          .writeUint64(0x2n)
          .writeString16('Reading')
          .writeUint32(8) // kOrange -> orange
          .build(),
      ),

      // Tab 102: already restored -> excluded
      snssCommand(
        1,
        navigationPickle({
          tabId: 102,
          index: 0,
          url: 'https://already-restored.example.test/',
          title: 'Already Restored',
        }),
      ),
      snssCommand(
        2,
        (() => {
          const b = Buffer.alloc(4)
          b.writeInt32LE(102, 0)
          return b
        })(),
      ),

      // Tab 103: pinned closed tab
      snssCommand(4, int32Pair(103, 0)),
      snssCommand(5, Buffer.from([1])),
      snssCommand(
        1,
        navigationPickle({
          tabId: 103,
          index: 0,
          url: 'https://pinned-closed.example.test/',
          title: 'Pinned App',
        }),
      ),
    ]

    const result = parseChromeSnssBuffer(snssFile(commands, 3), 'tabs')
    expect(result.tabs).toEqual([
      {
        url: 'https://pinned-closed.example.test/',
        title: 'Pinned App',
        pinned: true,
        homeUrl: 'https://pinned-closed.example.test/',
      },
      {
        url: 'https://closed-one.example.test/article',
        title: 'Article One',
        groupName: 'Reading',
        groupColor: 'orange',
      },
    ])
    expect(JSON.stringify(result)).not.toContain('SENSITIVE_FORM_DRAFT')
    expect(JSON.stringify(result)).not.toContain('already-restored.example.test')
  })

  it('reads v3 range pruning and ignores user agent overrides', () => {
    const range = Buffer.concat([int32Pair(7, 1), Buffer.from([2, 0, 0, 0])])
    const file = snssFile(
      [
        ...[0, 1, 2, 3].map((index) =>
          snssCommand(
            6,
            navigationPickle({ tabId: 7, index, url: 'https://test.dev/' + index, title: 'Page' }),
          ),
        ),
        snssCommand(24, range),
        snssCommand(29, new PickleBuilder().writeInt32(7).writeInt32(1).writeInt32(1).build()),
        snssCommand(7, int32Pair(7, 1)),
      ],
      3,
    )
    expect(parseChromeSnssBuffer(file, 'session').tabs[0]?.url).toBe('https://test.dev/3')
  })

  it('rejects encrypted SNSS v5 files, non-SNSS files, and tolerates a truncated trailing record with warning', () => {
    // Version 5 encrypted SNSS
    expect(() => parseChromeSnssBuffer(snssFile([], 5), 'session')).toThrow(
      /Encrypted Chrome session files cannot be imported/i,
    )
    // Invalid header
    expect(() => parseChromeSnssBuffer(Buffer.from('NOTSNSS!1234'), 'session')).toThrow(
      /valid Chrome SNSS session header/i,
    )
    // Truncated trailing record after a valid tab command
    const valid = snssFile([
      snssCommand(0, int32Pair(1, 1)),
      snssCommand(
        6,
        navigationPickle({
          tabId: 1,
          index: 0,
          url: 'https://survived.example.test/',
          title: 'Survived',
        }),
      ),
    ])
    const truncatedTail = Buffer.from([0x20, 0x00, 0x06, 0x01, 0x02]) // claims 32 bytes, only 3 present
    const parsed = parseChromeSnssBuffer(Buffer.concat([valid, truncatedTail]), 'session')
    expect(parsed.tabs).toEqual([{ url: 'https://survived.example.test/', title: 'Survived' }])
    expect(parsed.warnings[0]).toMatch(/ended mid-record/i)
  })

  it('caps SNSS tabs at tabLimit keeping pinned tabs first and maps all Chrome color IDs', () => {
    const commands: Buffer[] = []
    for (let i = 1; i <= 5; i++) {
      commands.push(snssCommand(0, int32Pair(1, i)))
      commands.push(snssCommand(2, int32Pair(i, i)))
      commands.push(
        snssCommand(
          6,
          navigationPickle({
            tabId: i,
            index: 0,
            url: `https://tab.example.test/${i}`,
            title: `Tab ${i}`,
          }),
        ),
      )
    }
    commands.push(snssCommand(12, pinnedPayload(5, true)))

    const result = parseChromeSnssBuffer(snssFile(commands), 'session', { tabLimit: 3 })
    expect(result.tabs).toHaveLength(3)
    expect(result.tabs[0]).toMatchObject({
      url: 'https://tab.example.test/5',
      pinned: true,
    })
    expect(result.warnings[0]).toContain('Kept 3 unique open tabs (2 additional tabs omitted).')

    expect(mapChromeTabGroupColorId(0)).toBe('blue')
    expect(mapChromeTabGroupColorId(1)).toBe('blue')
    expect(mapChromeTabGroupColorId(2)).toBe('orange')
    expect(mapChromeTabGroupColorId(3)).toBe('orange')
    expect(mapChromeTabGroupColorId(4)).toBe('green')
    expect(mapChromeTabGroupColorId(5)).toBe('purple')
    expect(mapChromeTabGroupColorId(6)).toBe('purple')
    expect(mapChromeTabGroupColorId(7)).toBe('blue')
    expect(mapChromeTabGroupColorId(8)).toBe('orange')
  })
})

describe('Main-process Electron picker and combined Chrome profile import', () => {
  it('returns canceled result without reading files when the user cancels the Electron dialog', async () => {
    electronMock.showOpenDialog.mockResolvedValue({ canceled: true, filePaths: [] })
    const fakeWindow = { id: 1 } as never

    const result = await pickAndImportChromeProfileFiles(fakeWindow, {
      tempRoot: snapshotTempRoot,
    })

    expect(electronMock.showOpenDialog).toHaveBeenCalledWith(fakeWindow, {
      title: 'Import Chrome History or Session files',
      buttonLabel: 'Import',
      properties: ['openFile', 'multiSelections', 'showHiddenFiles'],
    })
    expect(result).toEqual({
      canceled: true,
      sources: [],
      bookmarks: [],
      history: [],
      tabs: [],
      skipped: { bookmarks: 0, history: 0, tabs: 0 },
      warnings: [],
    })
  })

  it('imports manually chosen History SQLite + Sessions/Session_* + Tabs_* together via the Electron picker', async () => {
    const sessionsDir = join(tempDir, 'Sessions')
    await mkdir(sessionsDir, { recursive: true })

    const historyPath = join(tempDir, 'History')
    const db = new DatabaseSync(historyPath)
    db.exec(
      'CREATE TABLE urls (id INTEGER PRIMARY KEY, url TEXT, title TEXT, last_visit_time INTEGER, hidden INTEGER DEFAULT 0);',
    )
    db.prepare('INSERT INTO urls VALUES (1, ?, ?, ?, 0)').run(
      'https://history.example.test/',
      'History Entry',
      toWebkitUsec(NOW - 12_000),
    )
    db.close()

    const sessionPath = join(sessionsDir, 'Session_13374215984123456')
    await writeFile(
      sessionPath,
      snssFile([
        snssCommand(0, int32Pair(1, 1)),
        snssCommand(
          6,
          navigationPickle({
            tabId: 1,
            index: 0,
            url: 'https://open.example.test/',
            title: 'Open Tab',
          }),
        ),
      ]),
    )

    const tabsPath = join(sessionsDir, 'Tabs_13374215984123456')
    await writeFile(
      tabsPath,
      snssFile([
        snssCommand(
          1,
          navigationPickle({
            tabId: 9,
            index: 0,
            url: 'https://recent.example.test/',
            title: 'Recently Closed Tab',
          }),
        ),
      ]),
    )

    electronMock.showOpenDialog.mockResolvedValue({
      canceled: false,
      filePaths: [historyPath, sessionPath, tabsPath],
    })

    const result = await pickAndImportChromeProfileFiles({ id: 1 } as never, {
      now: NOW,
      tempRoot: snapshotTempRoot,
    })

    expect(result).toEqual({
      canceled: false,
      sources: ['chrome-history-sqlite', 'chrome-session-snss', 'chrome-tabs-snss'],
      bookmarks: [],
      history: [
        {
          url: 'https://history.example.test/',
          title: 'History Entry',
          visitedAt: NOW - 12_000,
        },
      ],
      tabs: [
        { url: 'https://open.example.test/', title: 'Open Tab' },
        { url: 'https://recent.example.test/', title: 'Recently Closed Tab' },
      ],
      skipped: { bookmarks: 0, history: 0, tabs: 0 },
      warnings: [],
    })
  })

  it('enforces maxFiles, per-file size bounds, batch size bounds, and rejects symlinks for SNSS files', async () => {
    const sessionsDir = join(tempDir, 'Sessions')
    await mkdir(sessionsDir, { recursive: true })
    const s1 = join(sessionsDir, 'Session_1001')
    const s2 = join(sessionsDir, 'Session_1002')
    const validSnss = snssFile([
      snssCommand(0, int32Pair(1, 1)),
      snssCommand(
        6,
        navigationPickle({
          tabId: 1,
          index: 0,
          url: 'https://bounded.example.test/',
          title: 'Bounded',
        }),
      ),
    ])
    await writeFile(s1, validSnss)
    await writeFile(s2, validSnss)

    await expect(
      importChromeProfileFiles([s1, s2], { maxFiles: 1, tempRoot: snapshotTempRoot }),
    ).rejects.toThrow(/up to 1 Chrome profile files/i)

    await expect(
      importChromeProfileFiles([s1], { maxSessionBytes: 16, tempRoot: snapshotTempRoot }),
    ).rejects.toThrow(/Chrome session file up to/i)

    await expect(
      importChromeProfileFiles([s1, s2], {
        maxSessionBytes: validSnss.byteLength + 10,
        maxBatchBytes: validSnss.byteLength + 10,
        tempRoot: snapshotTempRoot,
      }),
    ).rejects.toThrow(/Chrome profile files at once/i)

    const symPath = join(sessionsDir, 'Session_1003')
    await symlink(s1, symPath)
    await expect(
      importChromeProfileFiles([symPath], { tempRoot: snapshotTempRoot }),
    ).rejects.toThrow(/symlinks and folders are not allowed/i)
  })
})
