import { randomUUID } from 'node:crypto'
import { copyFileSync, existsSync, readdirSync, rmSync, statSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { HttpError } from '../errors.js'

export interface ExternalBrowserProfile {
  id: string
  browser: 'chrome' | 'chromium' | 'edge' | 'brave' | 'vivaldi'
  profileName: string
  cookieDbPath: string
}

export interface ImportedCookieRecord {
  name: string
  value: string
  domain: string
  path: string
  secure: boolean
  httpOnly: boolean
  expiresAt?: string
}

function browserBaseDirs(
  home = homedir(),
  platform = process.platform,
): {
  browser: ExternalBrowserProfile['browser']
  dir: string
}[] {
  if (platform === 'darwin') {
    const base = join(home, 'Library', 'Application Support')
    return [
      { browser: 'chrome', dir: join(base, 'Google', 'Chrome') },
      { browser: 'chromium', dir: join(base, 'Chromium') },
      { browser: 'edge', dir: join(base, 'Microsoft Edge') },
      { browser: 'brave', dir: join(base, 'BraveSoftware', 'Brave-Browser') },
      { browser: 'vivaldi', dir: join(base, 'Vivaldi') },
    ]
  }
  if (platform === 'win32') {
    const local = process.env.LOCALAPPDATA ?? join(home, 'AppData', 'Local')
    return [
      { browser: 'chrome', dir: join(local, 'Google', 'Chrome', 'User Data') },
      { browser: 'edge', dir: join(local, 'Microsoft', 'Edge', 'User Data') },
      { browser: 'brave', dir: join(local, 'BraveSoftware', 'Brave-Browser', 'User Data') },
      { browser: 'vivaldi', dir: join(local, 'Vivaldi', 'User Data') },
    ]
  }
  const cfg = join(home, '.config')
  return [
    { browser: 'chrome', dir: join(cfg, 'google-chrome') },
    { browser: 'chromium', dir: join(cfg, 'chromium') },
    { browser: 'edge', dir: join(cfg, 'microsoft-edge') },
    { browser: 'brave', dir: join(cfg, 'BraveSoftware', 'Brave-Browser') },
    { browser: 'vivaldi', dir: join(cfg, 'vivaldi') },
  ]
}

/** Discover local Chromium-family profiles only when explicitly invoked by a paired human. */
export function discoverLocalBrowserProfiles(
  home = homedir(),
  platform = process.platform,
): ExternalBrowserProfile[] {
  const found: ExternalBrowserProfile[] = []
  for (const { browser, dir } of browserBaseDirs(home, platform)) {
    if (!existsSync(dir)) continue
    let entries: string[]
    try {
      entries = readdirSync(dir)
    } catch {
      continue
    }
    for (const name of entries) {
      if (name !== 'Default' && !name.startsWith('Profile ')) continue
      const full = join(dir, name)
      try {
        if (!statSync(full).isDirectory()) continue
      } catch {
        continue
      }
      const cookieDbPath = existsSync(join(full, 'Network', 'Cookies'))
        ? join(full, 'Network', 'Cookies')
        : join(full, 'Cookies')
      if (!existsSync(cookieDbPath)) continue
      found.push({
        id: `${browser}:${name}`,
        browser,
        profileName: name,
        cookieDbPath,
      })
    }
  }
  return found
}

/** Read plaintext cookie entries safely from a local Chromium-family `Cookies` SQLite file by
 * copying it to a temporary snapshot first (never locking or modifying the user's browser DB).
 * OS-keychain-encrypted rows (`encrypted_value` without plaintext `value`) are counted and skipped transparently. */
export function readLocalChromiumCookies(cookieDbPath: string): {
  cookies: ImportedCookieRecord[]
  encryptedSkipped: number
} {
  if (!existsSync(cookieDbPath)) throw new HttpError(404, 'Browser cookie database not found.')
  const snapshotPath = join(tmpdir(), `dovo-cookie-snap-${randomUUID()}.sqlite`)
  try {
    copyFileSync(cookieDbPath, snapshotPath)
    const db = new Database(snapshotPath, { readonly: true })
    try {
      const rows = db
        .prepare<
          [],
          {
            host_key: string
            name: string
            value: string
            path: string
            is_secure: number
            is_httponly: number
            expires_utc: number
          }
        >(
          'SELECT host_key, name, value, path, is_secure, is_httponly, expires_utc FROM cookies LIMIT 5000',
        )
        .all()
      const cookies: ImportedCookieRecord[] = []
      let encryptedSkipped = 0
      for (const row of rows) {
        if (!row.value) {
          encryptedSkipped++
          continue
        }
        const unixMs = row.expires_utc > 0 ? Math.floor(row.expires_utc / 1000 - 11644473600000) : 0
        cookies.push({
          domain: row.host_key,
          name: row.name,
          value: row.value,
          path: row.path || '/',
          secure: Boolean(row.is_secure),
          httpOnly: Boolean(row.is_httponly),
          ...(unixMs > 0 && Number.isFinite(unixMs)
            ? { expiresAt: new Date(unixMs).toISOString() }
            : {}),
        })
      }
      return { cookies, encryptedSkipped }
    } finally {
      db.close()
    }
  } finally {
    rmSync(snapshotPath, { force: true })
  }
}

export interface PlaywrightImportCookie {
  name: string
  value: string
  domain: string
  path: string
  secure: boolean
  httpOnly: boolean
  sameSite: 'Lax'
  expires: number
}

/** Convert stored imported cookie records into Playwright `context.addCookies` entries, skipping already-expired cookies. */
export function toPlaywrightCookies(
  records: readonly ImportedCookieRecord[],
  nowMs = Date.now(),
): PlaywrightImportCookie[] {
  const result: PlaywrightImportCookie[] = []
  for (const record of records) {
    if (!record.name || !record.domain) continue
    let expires = -1
    if (record.expiresAt) {
      const parsedMs = Date.parse(record.expiresAt)
      if (!Number.isFinite(parsedMs) || parsedMs <= nowMs) continue
      expires = Math.floor(parsedMs / 1000)
    }
    result.push({
      name: record.name,
      value: record.value,
      domain: record.domain.trim(),
      path: record.path || '/',
      secure: Boolean(record.secure),
      httpOnly: Boolean(record.httpOnly),
      sameSite: 'Lax',
      expires,
    })
  }
  return result
}

/** Host-only isolated cookie import ledger with reversible per-batch rollback.
 * Never replicates cookies to paired clients and never imports into private profiles. */
export class BrowserCookieImportStore {
  constructor(private readonly db: Database.Database) {
    db.exec(`CREATE TABLE IF NOT EXISTS browser_imported_cookies (
      id TEXT PRIMARY KEY,
      batch_id TEXT NOT NULL,
      dovo_profile_id TEXT NOT NULL,
      source_browser TEXT NOT NULL,
      domain TEXT NOT NULL,
      name TEXT NOT NULL,
      payload TEXT NOT NULL,
      imported_at TEXT NOT NULL
    )`)
    db.exec(
      `CREATE INDEX IF NOT EXISTS idx_imported_cookies_profile ON browser_imported_cookies (dovo_profile_id, batch_id)`,
    )
  }

  importCookies(input: {
    dovoProfileId: string
    sourceBrowser: string
    domains?: readonly string[]
    cookies: readonly ImportedCookieRecord[]
  }): {
    batchId: string
    importedCount: number
    skippedCount: number
    importedCookies: ImportedCookieRecord[]
  } {
    if (input.dovoProfileId.toLowerCase().includes('private')) {
      throw new HttpError(400, 'Private browser tabs never accept imported cookies.')
    }
    const allowedDomains = input.domains?.length
      ? new Set(input.domains.map((d) => d.trim().toLowerCase().replace(/^\./, '')))
      : undefined

    const batchId = randomUUID()
    const now = new Date().toISOString()
    let importedCount = 0
    let skippedCount = 0
    const importedCookies: ImportedCookieRecord[] = []

    const insert = this.db.prepare(
      `INSERT INTO browser_imported_cookies
        (id, batch_id, dovo_profile_id, source_browser, domain, name, payload, imported_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )

    for (const cookie of input.cookies) {
      const normalizedDomain = cookie.domain.trim().toLowerCase().replace(/^\./, '')
      if (
        allowedDomains &&
        ![...allowedDomains].some(
          (allowed) => normalizedDomain === allowed || normalizedDomain.endsWith(`.${allowed}`),
        )
      ) {
        skippedCount++
        continue
      }
      insert.run(
        randomUUID(),
        batchId,
        input.dovoProfileId,
        input.sourceBrowser,
        normalizedDomain,
        cookie.name,
        JSON.stringify(cookie),
        now,
      )
      importedCookies.push(cookie)
      importedCount++
    }

    return { batchId, importedCount, skippedCount, importedCookies }
  }

  listCookies(dovoProfileId: string): ImportedCookieRecord[] {
    if (dovoProfileId.toLowerCase().includes('private')) return []
    const rows = this.db
      .prepare<[string], { payload: string }>(
        `SELECT payload FROM browser_imported_cookies
         WHERE dovo_profile_id = ?
         ORDER BY imported_at ASC`,
      )
      .all(dovoProfileId)
    const cookies: ImportedCookieRecord[] = []
    for (const row of rows) {
      try {
        const parsed = JSON.parse(row.payload) as ImportedCookieRecord
        if (parsed && typeof parsed.name === 'string' && typeof parsed.domain === 'string') {
          cookies.push(parsed)
        }
      } catch {
        // Ignore corrupt rows without breaking other cookies.
      }
    }
    return cookies
  }

  listBatches(dovoProfileId: string): {
    batchId: string
    sourceBrowser: string
    count: number
    importedAt: string
  }[] {
    return this.db
      .prepare<
        [string],
        { batchId: string; sourceBrowser: string; count: number; importedAt: string }
      >(
        `SELECT batch_id AS batchId, source_browser AS sourceBrowser, COUNT(*) AS count, MAX(imported_at) AS importedAt
         FROM browser_imported_cookies
         WHERE dovo_profile_id = ?
         GROUP BY batch_id, source_browser
         ORDER BY importedAt DESC`,
      )
      .all(dovoProfileId)
  }

  clearBatch(
    dovoProfileId: string,
    batchId?: string,
  ): { removedCount: number; removedCookies: ImportedCookieRecord[] } {
    const existingRows = batchId
      ? this.db
          .prepare<[string, string], { payload: string }>(
            'SELECT payload FROM browser_imported_cookies WHERE dovo_profile_id = ? AND batch_id = ?',
          )
          .all(dovoProfileId, batchId)
      : this.db
          .prepare<[string], { payload: string }>(
            'SELECT payload FROM browser_imported_cookies WHERE dovo_profile_id = ?',
          )
          .all(dovoProfileId)
    const removedCookies: ImportedCookieRecord[] = []
    for (const row of existingRows) {
      try {
        const parsed = JSON.parse(row.payload) as ImportedCookieRecord
        if (parsed && typeof parsed.name === 'string' && typeof parsed.domain === 'string') {
          removedCookies.push(parsed)
        }
      } catch {
        // Ignore corrupt rows.
      }
    }
    const info = batchId
      ? this.db
          .prepare(
            'DELETE FROM browser_imported_cookies WHERE dovo_profile_id = ? AND batch_id = ?',
          )
          .run(dovoProfileId, batchId)
      : this.db
          .prepare('DELETE FROM browser_imported_cookies WHERE dovo_profile_id = ?')
          .run(dovoProfileId)
    return { removedCount: info.changes, removedCookies }
  }
}
