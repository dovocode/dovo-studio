import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, expect, it } from 'vite-plus/test'
import { AccountStore, hash, HOT_PATH_MAINTENANCE_LIMIT } from './store.js'
import { PushStore } from './push-store.js'
import { InternetStore } from './internet-store.js'
import { RemoteMcpStore } from './remote-mcp-store.js'
import { sharingKeySyncApi } from './sharing-key-sync.js'

const cleanupResources: Array<() => void> = []
afterEach(() => {
  for (const dispose of cleanupResources.splice(0).reverse()) dispose()
})

function explain(db: DatabaseSync, sql: string) {
  return db
    .prepare(`EXPLAIN QUERY PLAN ${sql}`)
    .all()
    .map((row) => String(row.detail))
}

function expectIndexedPlan(db: DatabaseSync, sql: string, expectedIndex: RegExp) {
  const details = explain(db, sql)
  const joined = details.join('\n')
  expect(joined, `Expected indexed plan for:\n${sql}\nGot:\n${joined}`).toMatch(expectedIndex)
  expect(joined, `Unexpected full table scan for:\n${sql}\nGot:\n${joined}`).not.toMatch(
    /\bSCAN\s+\w+/i,
  )
  expect(joined, `Unexpected temp B-tree sort for:\n${sql}\nGot:\n${joined}`).not.toMatch(
    /USE TEMP B-TREE/i,
  )
}

function setupAllStores(path = ':memory:', now = () => 1_700_000_000_000) {
  const accounts = new AccountStore(path, now)
  cleanupResources.push(() => accounts.db.close())
  const push = new PushStore(accounts)
  const internet = new InternetStore(accounts, 'https://connect.test')
  const remoteMcp = new RemoteMcpStore(accounts, internet)
  sharingKeySyncApi(accounts)
  return { accounts, push, internet, remoteMcp }
}

it('uses indexes without full table scans or temp B-tree sorts for every Connect maintenance query', () => {
  let clock = 1_700_000_000_000
  const { accounts, push, internet, remoteMcp } = setupAllStores(':memory:', () => clock)
  const db = accounts.db

  // Seed representative rows so the query planner sees populated tables.
  db.exec('BEGIN IMMEDIATE')
  for (let i = 0; i < 60; i++) {
    const expired = clock - 10_000 - i
    const active = clock + 60_000 + i
    const expToken = hash(`exp-session-${i}`)
    const actToken = hash(`act-session-${i}`)
    const childToken = hash(`child-session-${i}`)
    db.prepare('INSERT INTO users VALUES(?,?)').run(`user-${i}`, `User ${i}`)
    db.prepare('INSERT INTO logins VALUES(?,?,?)').run(
      `login-${i}`,
      JSON.stringify({
        id: `login-${i}`,
        tokenHash: hash(`login-tok-${i}`),
        code: 'AAAA',
        expires: expired,
      }),
      expired,
    )
    db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(expToken, `user-${i}`, expired)
    db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(actToken, `user-${i}`, active)
    db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(childToken, `user-${i}`, active)
    db.prepare('INSERT INTO artifact_sessions VALUES(?,?,?)').run(
      childToken,
      'https://artifacts.test',
      actToken,
    )
    db.prepare('INSERT INTO sharing_key_sync VALUES(?,?,?,?,NULL,?)').run(
      `pk-${i}`,
      `user-${i}`,
      expToken,
      0,
      expired,
    )
    db.prepare('INSERT INTO push_subscriptions VALUES(?,?,?,?)').run(
      expToken,
      'runtime-a',
      hash(`push-${i}`),
      '{}',
    )
    db.prepare('INSERT INTO live_activity_grants VALUES(?,?,?,?,?,?)').run(
      expToken,
      'runtime-a',
      `act-${i}`,
      hash(`la-${i}`),
      '{}',
      expired,
    )
    db.prepare('INSERT INTO internet_hosts VALUES(?,?,?,?,?,?,?,?)').run(
      `user-${i}`,
      'host-a',
      'Mac',
      'id',
      'pub',
      actToken,
      hash(`grant-${i}`),
      clock,
    )
    db.prepare('INSERT INTO internet_requests VALUES(?,?,?,?,?,NULL,?)').run(
      `req-${i}`,
      `user-${i}`,
      'host-a',
      expToken,
      'client-pub',
      expired,
    )
    db.prepare('INSERT INTO remote_mcp_clients VALUES(?,?,?,?)').run(
      `client-${i}`,
      'runtime-a',
      '{}',
      expired,
    )
    db.prepare('INSERT INTO remote_mcp_browser VALUES(?,?,?)').run(`browser-${i}`, '{}', expired)
    db.prepare('INSERT INTO remote_mcp_codes VALUES(?,?,?)').run(`code-${i}`, '{}', expired)
    db.prepare('INSERT INTO remote_mcp_grants VALUES(?,?,?,?,?,?,?)').run(
      `grant-${i}`,
      `user-${i}`,
      '{}',
      hash(`acc-${i}`),
      hash(`ref-${i}`),
      expired,
      expired,
    )
  }
  db.exec('COMMIT')
  db.exec('ANALYZE')

  expectIndexedPlan(
    db,
    'SELECT rowid FROM logins WHERE expires<=? ORDER BY expires LIMIT ?',
    /USING COVERING INDEX logins_expires/,
  )
  expectIndexedPlan(db, 'DELETE FROM logins WHERE rowid=?', /USING INTEGER PRIMARY KEY/)
  expectIndexedPlan(
    db,
    'SELECT count(*) AS n FROM logins WHERE expires>?',
    /USING COVERING INDEX logins_expires/,
  )
  expectIndexedPlan(
    db,
    "SELECT id FROM logins WHERE json_extract(value,'$.tokenHash')=? AND expires>?",
    /USING (?:COVERING )?INDEX logins_token_hash/,
  )
  expectIndexedPlan(
    db,
    "DELETE FROM logins WHERE json_extract(value,'$.tokenHash')=?",
    /USING (?:COVERING )?INDEX logins_token_hash/,
  )
  expectIndexedPlan(
    db,
    'SELECT rowid FROM sessions WHERE expires<=? ORDER BY expires LIMIT ?',
    /USING COVERING INDEX sessions_expires/,
  )
  expectIndexedPlan(db, 'DELETE FROM sessions WHERE rowid=?', /USING INTEGER PRIMARY KEY/)
  expectIndexedPlan(
    db,
    'DELETE FROM sessions WHERE user=?',
    /USING (?:COVERING )?INDEX sessions_user/,
  )
  expectIndexedPlan(
    db,
    'SELECT a.token FROM artifact_sessions a CROSS JOIN sessions s ON s.token=a.token WHERE a.parent=? AND s.expires<=? LIMIT ?',
    /USING (?:COVERING )?INDEX artifact_sessions_parent/,
  )
  expectIndexedPlan(
    db,
    'SELECT rowid FROM sharing_key_sync WHERE seen<=? ORDER BY seen LIMIT ?',
    /USING COVERING INDEX sharing_key_sync_seen/,
  )
  expectIndexedPlan(
    db,
    'SELECT k.rowid FROM sessions s CROSS JOIN sharing_key_sync k ON k.session=s.token WHERE s.expires<=? ORDER BY s.expires LIMIT ?',
    /USING (?:COVERING )?INDEX sessions_expires[\s\S]*USING COVERING INDEX sharing_key_sync_session/,
  )
  expectIndexedPlan(
    db,
    'SELECT k.public_key FROM sharing_key_sync k JOIN sessions s ON s.token=k.session WHERE k.user=? AND k.has_key=0 AND k.answer IS NULL AND k.seen>? AND s.expires>? AND k.public_key<>?',
    /USING (?:COVERING )?INDEX sharing_key_sync_user/,
  )
  expectIndexedPlan(
    db,
    'SELECT rowid FROM live_activity_grants WHERE expires<=? ORDER BY expires LIMIT ?',
    /USING COVERING INDEX live_activity_grants_expires/,
  )
  expectIndexedPlan(
    db,
    'SELECT g.rowid FROM sessions s CROSS JOIN live_activity_grants g ON g.session=s.token WHERE s.expires<=? ORDER BY s.expires LIMIT ?',
    /USING (?:COVERING )?INDEX sessions_expires[\s\S]*USING COVERING INDEX sqlite_autoindex_live_activity_grants_\d+/,
  )
  expectIndexedPlan(
    db,
    'SELECT p.rowid FROM sessions s CROSS JOIN push_subscriptions p ON p.session=s.token WHERE s.expires<=? ORDER BY s.expires LIMIT ?',
    /USING (?:COVERING )?INDEX sessions_expires[\s\S]*USING COVERING INDEX sqlite_autoindex_push_subscriptions_\d+/,
  )
  expectIndexedPlan(
    db,
    'DELETE FROM internet_requests WHERE user=? AND host=? AND NOT EXISTS (SELECT 1 FROM sessions s WHERE s.token=internet_requests.session AND s.expires>?)',
    /USING COVERING INDEX sqlite_autoindex_internet_requests_2[\s\S]*USING (?:COVERING )?INDEX sqlite_autoindex_sessions_1/,
  )
  expectIndexedPlan(
    db,
    'SELECT r.rowid FROM sessions s CROSS JOIN internet_requests r ON r.session=s.token WHERE s.expires<=? ORDER BY s.expires LIMIT ?',
    /USING (?:COVERING )?INDEX sessions_expires[\s\S]*USING COVERING INDEX internet_requests_session/,
  )
  expectIndexedPlan(
    db,
    'SELECT rowid FROM remote_mcp_clients WHERE expires<=? ORDER BY expires LIMIT ?',
    /USING COVERING INDEX remote_mcp_clients_expires/,
  )
  expectIndexedPlan(
    db,
    'SELECT count(*) AS count FROM remote_mcp_clients WHERE runtime=? AND expires>?',
    /USING COVERING INDEX remote_mcp_clients_runtime/,
  )
  expectIndexedPlan(
    db,
    'SELECT rowid FROM remote_mcp_browser WHERE expires<=? ORDER BY expires LIMIT ?',
    /USING COVERING INDEX remote_mcp_browser_expires/,
  )
  expectIndexedPlan(
    db,
    'SELECT rowid FROM remote_mcp_codes WHERE expires<=? ORDER BY expires LIMIT ?',
    /USING COVERING INDEX remote_mcp_codes_expires/,
  )
  expectIndexedPlan(
    db,
    'SELECT rowid FROM remote_mcp_grants WHERE expires<=? ORDER BY expires LIMIT ?',
    /USING COVERING INDEX remote_mcp_grants_expires/,
  )
  expectIndexedPlan(
    db,
    'SELECT value FROM remote_mcp_grants WHERE user=?',
    /USING (?:COVERING )?INDEX remote_mcp_grants_user/,
  )

  // Also capture every SQL query actually prepared by store maintenance and verify none scan tables.
  const prepared: string[] = []
  const originalPrepare = db.prepare.bind(db)
  db.prepare = ((sql: string) => {
    prepared.push(sql)
    return originalPrepare(sql)
  }) as typeof db.prepare
  try {
    accounts.cleanup(5)
    accounts.cleanupSharingKeys(5)
    push.cleanup(5)
    internet.cleanup(5)
    remoteMcp.cleanup(5)
  } finally {
    db.prepare = originalPrepare
  }
  const maintenanceQueries = prepared.filter(
    (sql) => !sql.includes('sqlite_master') && /^\s*(SELECT|DELETE)\b/i.test(sql),
  )
  expect(maintenanceQueries.length).toBeGreaterThan(0)
  for (const sql of new Set(maintenanceQueries)) {
    expectIndexedPlan(db, sql, /USING (?:COVERING INDEX|INDEX|INTEGER PRIMARY KEY)/)
  }
})

it('prunes expired Connect rows in bounded batches while cascading dependents and preserving active rows', () => {
  let clock = 1_700_000_000_000
  const { accounts } = setupAllStores(':memory:', () => clock)
  const db = accounts.db

  const count = (table: string) => Number(db.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n)

  db.exec('BEGIN IMMEDIATE')
  for (let i = 0; i < 12; i++) {
    const exp = clock - 1_000_000 + i * 10
    const parentToken = hash(`expired-parent-${i}`)
    const childToken = hash(`expired-child-${i}`)
    db.prepare('INSERT INTO users VALUES(?,?)').run(`exp-user-${i}`, `Expired ${i}`)
    db.prepare('INSERT INTO logins VALUES(?,?,?)').run(`exp-login-${i}`, '{}', exp)
    db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(parentToken, `exp-user-${i}`, exp)
    // Child session still has a future expiry; deleting its expired parent must cascade to it.
    db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(
      childToken,
      `exp-user-${i}`,
      clock + 3_600_000,
    )
    db.prepare('INSERT INTO artifact_sessions VALUES(?,?,?)').run(
      childToken,
      'https://artifacts.test',
      parentToken,
    )
    db.prepare('INSERT INTO reusable_grants VALUES(?,?,?)').run(childToken, 'nonce', 'artifacts')
    db.prepare('INSERT INTO artifact_feed_grants VALUES(?,?)').run(childToken, `pub-${i}`)
    db.prepare('INSERT INTO organization_sessions VALUES(?,?,?,?)').run(
      parentToken,
      'org-1',
      'Org',
      'v1',
    )
    db.prepare('INSERT INTO push_subscriptions VALUES(?,?,?,?)').run(
      parentToken,
      'runtime-a',
      hash(`exp-push-${i}`),
      '{}',
    )
    db.prepare('INSERT INTO live_activity_grants VALUES(?,?,?,?,?,?)').run(
      parentToken,
      'runtime-a',
      'act-1',
      hash(`exp-la-${i}`),
      '{}',
      clock + 3_600_000,
    )
    db.prepare('INSERT INTO internet_requests VALUES(?,?,?,?,?,NULL,?)').run(
      `exp-req-${i}`,
      `exp-user-${i}`,
      'host-a',
      parentToken,
      'pub',
      exp,
    )
    db.prepare('INSERT INTO sharing_key_sync VALUES(?,?,?,?,NULL,?)').run(
      `exp-pk-${i}`,
      `exp-user-${i}`,
      parentToken,
      0,
      clock - 1_000,
    )
    db.prepare('INSERT INTO remote_mcp_clients VALUES(?,?,?,?)').run(
      `exp-client-${i}`,
      'runtime-a',
      '{}',
      exp,
    )
    db.prepare('INSERT INTO remote_mcp_browser VALUES(?,?,?)').run(`exp-browser-${i}`, '{}', exp)
    db.prepare('INSERT INTO remote_mcp_codes VALUES(?,?,?)').run(`exp-code-${i}`, '{}', exp)
    db.prepare('INSERT INTO remote_mcp_grants VALUES(?,?,?,?,?,?,?)').run(
      `exp-grant-${i}`,
      `exp-user-${i}`,
      '{}',
      hash(`exp-acc-${i}`),
      hash(`exp-ref-${i}`),
      exp,
      exp,
    )
  }
  for (let i = 0; i < 3; i++) {
    const activeExp = clock + 3_600_000 + i * 10
    const parentToken = hash(`active-parent-${i}`)
    const childToken = hash(`active-child-${i}`)
    db.prepare('INSERT INTO users VALUES(?,?)').run(`act-user-${i}`, `Active ${i}`)
    db.prepare('INSERT INTO logins VALUES(?,?,?)').run(`act-login-${i}`, '{}', activeExp)
    db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(parentToken, `act-user-${i}`, activeExp)
    db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(childToken, `act-user-${i}`, activeExp)
    db.prepare('INSERT INTO artifact_sessions VALUES(?,?,?)').run(
      childToken,
      'https://artifacts.test',
      parentToken,
    )
    db.prepare('INSERT INTO reusable_grants VALUES(?,?,?)').run(childToken, 'nonce', 'artifacts')
    db.prepare('INSERT INTO artifact_feed_grants VALUES(?,?)').run(childToken, `act-pub-${i}`)
    db.prepare('INSERT INTO organization_sessions VALUES(?,?,?,?)').run(
      parentToken,
      'org-1',
      'Org',
      'v1',
    )
    db.prepare('INSERT INTO push_subscriptions VALUES(?,?,?,?)').run(
      parentToken,
      'runtime-a',
      hash(`act-push-${i}`),
      '{}',
    )
    db.prepare('INSERT INTO live_activity_grants VALUES(?,?,?,?,?,?)').run(
      parentToken,
      'runtime-a',
      'act-1',
      hash(`act-la-${i}`),
      '{}',
      activeExp,
    )
    db.prepare('INSERT INTO internet_requests VALUES(?,?,?,?,?,NULL,?)').run(
      `act-req-${i}`,
      `act-user-${i}`,
      'host-a',
      parentToken,
      'pub',
      clock,
    )
    db.prepare('INSERT INTO sharing_key_sync VALUES(?,?,?,?,NULL,?)').run(
      `act-pk-${i}`,
      `act-user-${i}`,
      parentToken,
      0,
      clock - 1_000,
    )
    db.prepare('INSERT INTO remote_mcp_clients VALUES(?,?,?,?)').run(
      `act-client-${i}`,
      'runtime-a',
      '{}',
      activeExp,
    )
    db.prepare('INSERT INTO remote_mcp_browser VALUES(?,?,?)').run(
      `act-browser-${i}`,
      '{}',
      activeExp,
    )
    db.prepare('INSERT INTO remote_mcp_codes VALUES(?,?,?)').run(`act-code-${i}`, '{}', activeExp)
    db.prepare('INSERT INTO remote_mcp_grants VALUES(?,?,?,?,?,?,?)').run(
      `act-grant-${i}`,
      `act-user-${i}`,
      '{}',
      hash(`act-acc-${i}`),
      hash(`act-ref-${i}`),
      activeExp,
      activeExp,
    )
  }
  db.exec('COMMIT')

  // First bounded pass: deletes exactly 5 expired rows per table and cascades their dependents.
  const first = accounts.cleanup(5)
  expect(first.hasMore).toBe(true)
  expect(count('logins')).toBe(10)
  expect(count('organization_sessions')).toBe(10)
  expect(count('artifact_sessions')).toBe(10)
  expect(count('reusable_grants')).toBe(10)
  expect(count('artifact_feed_grants')).toBe(10)
  expect(count('push_subscriptions')).toBe(10)
  expect(count('live_activity_grants')).toBe(10)
  expect(count('internet_requests')).toBe(10)
  expect(count('sharing_key_sync')).toBe(5) // 5 cascaded via deleted sessions + 5 via expired-session batch
  expect(count('remote_mcp_clients')).toBe(10)
  expect(count('remote_mcp_browser')).toBe(10)
  expect(count('remote_mcp_codes')).toBe(10)
  expect(count('remote_mcp_grants')).toBe(10)

  // Second bounded pass: 2 expired remain.
  const second = accounts.cleanup(5)
  expect(second.hasMore).toBe(true)
  expect(count('logins')).toBe(5)
  expect(count('organization_sessions')).toBe(5)
  expect(count('remote_mcp_grants')).toBe(5)

  // Third bounded pass: drains the remaining 2 expired rows and preserves all 3 active rows.
  const third = accounts.cleanup(5)
  expect(third.hasMore).toBe(false)
  expect(count('logins')).toBe(3)
  expect(count('sessions')).toBe(6) // 3 active parents + 3 active children
  expect(count('organization_sessions')).toBe(3)
  expect(count('artifact_sessions')).toBe(3)
  expect(count('reusable_grants')).toBe(3)
  expect(count('artifact_feed_grants')).toBe(3)
  expect(count('push_subscriptions')).toBe(3)
  expect(count('live_activity_grants')).toBe(3)
  expect(count('internet_requests')).toBe(3)
  expect(count('sharing_key_sync')).toBe(3)
  expect(count('remote_mcp_clients')).toBe(3)
  expect(count('remote_mcp_browser')).toBe(3)
  expect(count('remote_mcp_codes')).toBe(3)
  expect(count('remote_mcp_grants')).toBe(3)
})

it('keeps hot-path writes bounded and unblocked when expired rows exceed per-table limits', () => {
  const clock = 1_700_000_000_000
  const { accounts, remoteMcp } = setupAllStores(':memory:', () => clock)
  const db = accounts.db

  db.exec('BEGIN IMMEDIATE')
  for (let i = 0; i < 1_050; i++) {
    db.prepare('INSERT INTO logins VALUES(?,?,?)').run(`old-login-${i}`, '{}', clock - 1_000 - i)
  }
  for (let i = 0; i < 300; i++) {
    db.prepare('INSERT INTO remote_mcp_clients VALUES(?,?,?,?)').run(
      `old-client-${i}`,
      'runtime-a',
      '{}',
      clock - 1_000 - i,
    )
  }
  db.exec('COMMIT')

  // createLogin succeeds even with 1,050 expired rows and only deletes a bounded batch.
  const created = accounts.createLogin()
  expect(created.login.id).toBeTruthy()
  const remainingLogins = Number(db.prepare('SELECT count(*) AS n FROM logins').get()?.n)
  expect(remainingLogins).toBe(1_050 - HOT_PATH_MAINTENANCE_LIMIT + 1)

  // register succeeds even with 300 expired clients for the same runtime and only deletes a bounded batch.
  const client = remoteMcp.register('runtime-a', 'Client', ['https://app.test/callback'])
  expect(client.id).toBeTruthy()
  const remainingClients = Number(
    db.prepare('SELECT count(*) AS n FROM remote_mcp_clients').get()?.n,
  )
  expect(remainingClients).toBe(300 - HOT_PATH_MAINTENANCE_LIMIT + 1)
})

it('upgrades legacy Connect databases without secondary indexes or triggers cleanly', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dovo-connect-maint-'))
  cleanupResources.push(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'accounts.sqlite')
  const now = 1_700_000_000_000

  const legacy = new DatabaseSync(path)
  try {
    legacy.exec(`PRAGMA journal_mode=WAL;
      CREATE TABLE logins(id TEXT PRIMARY KEY,value TEXT NOT NULL,expires INTEGER NOT NULL);
      CREATE TABLE users(id TEXT PRIMARY KEY,name TEXT NOT NULL);
      CREATE TABLE deleted_accounts(id TEXT PRIMARY KEY,verified INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE sessions(token TEXT PRIMARY KEY,user TEXT NOT NULL,expires INTEGER NOT NULL);
      CREATE TABLE organization_sessions(token TEXT PRIMARY KEY,organization TEXT NOT NULL,name TEXT NOT NULL,policy TEXT NOT NULL);
      CREATE TABLE organization_identities(user TEXT PRIMARY KEY,organization TEXT NOT NULL);
      CREATE TABLE servers(user TEXT NOT NULL,id TEXT NOT NULL,name TEXT NOT NULL,address TEXT NOT NULL,PRIMARY KEY(user,id));
      CREATE TABLE artifact_sessions(token TEXT PRIMARY KEY,audience TEXT NOT NULL,parent TEXT);
      CREATE TABLE reusable_grants(token TEXT PRIMARY KEY,nonce TEXT NOT NULL,purpose TEXT NOT NULL);
      CREATE TABLE artifact_feed_grants(token TEXT PRIMARY KEY,publication TEXT NOT NULL);
      CREATE TABLE sharing_key_sync(public_key TEXT PRIMARY KEY,user TEXT NOT NULL,session TEXT NOT NULL,has_key INTEGER NOT NULL,answer TEXT,seen INTEGER NOT NULL);
      CREATE TABLE remote_mcp_clients(id TEXT PRIMARY KEY,runtime TEXT NOT NULL,value TEXT NOT NULL,expires INTEGER NOT NULL);`)
    for (let i = 0; i < 6; i++) {
      const token = hash(`legacy-sess-${i}`)
      legacy.prepare('INSERT INTO sessions VALUES(?,?,?)').run(token, `u-${i}`, now - 100 - i)
      legacy
        .prepare('INSERT INTO sharing_key_sync VALUES(?,?,?,?,NULL,?)')
        .run(`legacy-pk-${i}`, `u-${i}`, token, 0, now - 1_000)
      legacy
        .prepare('INSERT INTO remote_mcp_clients VALUES(?,?,?,?)')
        .run(`legacy-client-${i}`, 'rt', '{}', now - 100 - i)
    }
  } finally {
    legacy.close()
  }

  const upgraded = new AccountStore(path, () => now)
  cleanupResources.push(() => upgraded.db.close())

  expectIndexedPlan(
    upgraded.db,
    'SELECT rowid FROM sessions WHERE expires<=? ORDER BY expires LIMIT ?',
    /USING COVERING INDEX sessions_expires/,
  )
  expectIndexedPlan(
    upgraded.db,
    'SELECT rowid FROM remote_mcp_clients WHERE expires<=? ORDER BY expires LIMIT ?',
    /USING COVERING INDEX remote_mcp_clients_expires/,
  )

  const pass1 = upgraded.cleanup(4)
  expect(pass1.hasMore).toBe(true)
  expect(Number(upgraded.db.prepare('SELECT count(*) AS n FROM sessions').get()?.n)).toBe(2)
  expect(Number(upgraded.db.prepare('SELECT count(*) AS n FROM remote_mcp_clients').get()?.n)).toBe(
    2,
  )

  const pass2 = upgraded.cleanup(4)
  expect(pass2.hasMore).toBe(false)
  expect(Number(upgraded.db.prepare('SELECT count(*) AS n FROM sessions').get()?.n)).toBe(0)
  expect(Number(upgraded.db.prepare('SELECT count(*) AS n FROM sharing_key_sync').get()?.n)).toBe(0)
  expect(Number(upgraded.db.prepare('SELECT count(*) AS n FROM remote_mcp_clients').get()?.n)).toBe(
    0,
  )
})
