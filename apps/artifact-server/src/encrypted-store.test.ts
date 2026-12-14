import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, expect, it } from 'vite-plus/test'
import {
  newSharingKey,
  sharingUUID,
  sharingHash,
  sharingSigningKey,
  encryptSharing,
  encryptSharedContent,
  sharingReaderKeys,
  decryptSharing,
  decryptSharedContent,
  sharingReaderKeysSchema,
  shareRecordSchema,
  decode,
  ValidationError,
  encryptSuggestion,
  type ShareRecord,
  type SharingVault,
} from '@dovo/protocol'
import { ArtifactStore } from './store.js'
import { EncryptedShareStore } from './encrypted-store.js'
const close: Array<() => void> = []
afterEach(() => {
  for (const fn of close.splice(0)) fn()
})
function fixture() {
  let now = Date.now()
  const artifacts = new ArtifactStore(':memory:', () => now),
    store = new EncryptedShareStore(artifacts)
  close.push(() => artifacts.db.close())
  const id = sharingUUID(),
    link = sharingUUID(),
    invitation = sharingUUID(),
    linkKey = newSharingKey(),
    token = newSharingKey()
  const vault: SharingVault = {
    contentKey: newSharingKey(),
    signingSeed: newSharingKey(),
    suggestionSecret: newSharingKey(),
    grants: [],
  }
  const content = {
    kind: 'thread' as const,
    title: 'Hidden title',
    messages: [{ id: '1', role: 'user' as const, text: 'Hidden prompt' }],
  }
  const input: ShareRecord = {
    id,
    source: sharingHash('source'),
    kind: 'thread',
    version: 1,
    updatedAt: now,
    signingKey: sharingSigningKey(vault.signingSeed),
    packet: encryptSharedContent(id, sharingUUID(), content, vault),
    ownerBox: encryptSharing(vault, newSharingKey()),
    grants: [
      {
        id: link,
        tokenHash: sharingHash(token),
        expiresAt: now + 3600000,
        box: encryptSharing(sharingReaderKeys(vault), linkKey),
      },
      {
        id: invitation,
        userId: 'recipient',
        box: encryptSharing(sharingReaderKeys(vault), newSharingKey()),
      },
    ],
    paused: false,
    writerHash: sharingHash('writer'),
  }
  const saved = store.save('owner', 0, input)
  return {
    store,
    artifacts,
    saved,
    vault,
    content,
    id,
    link,
    invitation,
    linkKey,
    token,
    advance: (ms: number) => {
      now += ms
    },
  }
}
it('stores opaque ciphertext and keeps keys, titles and prompts out of hosting', () => {
  const f = fixture(),
    raw = JSON.stringify(f.artifacts.db.prepare('SELECT * FROM encrypted_shares').all())
  for (const secret of [
    f.content.title,
    f.content.messages[0]!.text,
    f.vault.contentKey,
    f.vault.suggestionSecret,
    f.linkKey,
    f.token,
  ])
    expect(raw).not.toContain(secret)
  const viewed = f.store.read(f.id, f.link, undefined, f.token)
  const keys = decode(sharingReaderKeysSchema, decryptSharing(viewed.box, f.linkKey))
  expect(decryptSharedContent(f.id, viewed.packet, keys)).toEqual(f.content)
  expect(f.store.list('owner')[0]).not.toHaveProperty('packet')
})
it('enforces invited identities, link tokens, expiry and owner-only management', () => {
  const f = fixture()
  expect(() => f.store.read(f.id, f.invitation)).toThrow('unavailable or access not granted')
  expect(() => f.store.read(f.id, f.invitation, 'stranger')).toThrow(
    'unavailable or access not granted',
  )
  expect(f.store.read(f.id, f.invitation, 'recipient').id).toBe(f.id)
  expect(() => f.store.read(f.id, f.link, undefined, 'wrong')).toThrow(
    'unavailable or access not granted',
  )
  expect(() => f.store.own(f.id, 'stranger')).toThrow('unavailable or access not granted')
  f.advance(3600001)
  expect(() => f.store.read(f.id, f.link, undefined, f.token)).toThrow(
    'unavailable or access not granted',
  )
})
it('rejects conflicting edits and revoked writers while preserving remaining access', () => {
  const f = fixture()
  expect(() => f.store.save('owner', 0, f.saved)).toThrow('changed')
  expect(() => f.store.update(f.id, 'wrong', 1, f.saved.packet)).toThrow('paused or revoked')
  const next = f.store.save('owner', 1, {
    ...f.saved,
    grants: f.saved.grants.filter((grant) => grant.id !== f.link),
    paused: true,
    writerHash: undefined,
  })
  expect(() => f.store.read(f.id, f.link, undefined, f.token)).toThrow(
    'unavailable or access not granted',
  )
  expect(f.store.read(f.id, f.invitation, 'recipient').version).toBe(next.version)
  expect(() => f.store.update(f.id, 'writer', next.version, f.saved.packet)).toThrow(
    'paused or revoked',
  )
  expect(() => f.store.save('stranger', next.version, next)).toThrow(
    'unavailable or access not granted',
  )
})
it('bounds and deduplicates encrypted suggestions and deletes them with the publication', () => {
  const f = fixture(),
    suggestion = encryptSuggestion(
      { shareId: f.id, revision: f.saved.packet.revision, text: 'Private suggestion', name: '' },
      sharingReaderKeys(f.vault).suggestionKey,
    )
  f.store.suggest(f.id, suggestion)
  f.store.suggest(f.id, suggestion)
  expect(() =>
    f.store.suggest(f.id, {
      ...suggestion,
      box: { ...suggestion.box, nonce: '0'.repeat(48) },
    }),
  ).toThrow('Suggestion already exists')
  expect(f.store.suggestions(f.id, 'owner')).toHaveLength(1)
  expect(
    JSON.stringify(f.artifacts.db.prepare('SELECT * FROM encrypted_suggestions').all()),
  ).not.toContain('Private suggestion')
  expect(() => f.store.suggestions(f.id, 'recipient')).toThrow('unavailable or access not granted')
  f.store.remove(f.id, 'owner')
  expect(f.artifacts.db.prepare('SELECT * FROM encrypted_suggestions').all()).toHaveLength(0)
})

it('returns a conflict when two publications target the same owner and source', () => {
  const f = fixture(),
    id = sharingUUID()
  expect(() =>
    f.store.save('owner', 0, {
      ...f.saved,
      id,
      packet: encryptSharedContent(id, sharingUUID(), f.content, f.vault),
    }),
  ).toThrow('Sharing changed')
  expect(f.store.list('owner')).toHaveLength(1)
})

it('keeps expired links inaccessible while allowing the owner to manage other readers and resume updates', () => {
  const f = fixture()
  f.advance(3600001)
  expect(() => f.store.read(f.id, f.link, undefined, f.token)).toThrow('unavailable')
  const saved = f.store.save('owner', f.saved.version, { ...f.saved, paused: true })
  expect(saved.paused).toBe(true)
  expect(f.store.read(f.id, f.invitation, 'recipient').id).toBe(f.id)
  expect(() => f.store.read(f.id, f.link, undefined, f.token)).toThrow('unavailable')
})

function tempDbPath() {
  const dir = mkdtempSync(join(tmpdir(), 'dovo-encrypted-shares-'))
  close.push(() => rmSync(dir, { recursive: true, force: true }))
  return join(dir, 'artifacts.sqlite')
}

function makeRecord(now: number, text = 'Hidden prompt', sourceSeed = sharingUUID()) {
  const id = sharingUUID(),
    link = sharingUUID(),
    invitation = sharingUUID(),
    linkKey = newSharingKey(),
    token = newSharingKey()
  const vault: SharingVault = {
    contentKey: newSharingKey(),
    signingSeed: newSharingKey(),
    suggestionSecret: newSharingKey(),
    grants: [],
  }
  const content = {
    kind: 'thread' as const,
    title: 'Hidden title',
    messages: [{ id: '1', role: 'user' as const, text }],
  }
  const record: ShareRecord = {
    id,
    source: sharingHash(sourceSeed),
    kind: 'thread',
    version: 1,
    updatedAt: now,
    signingKey: sharingSigningKey(vault.signingSeed),
    packet: encryptSharedContent(id, sharingUUID(), content, vault),
    ownerBox: encryptSharing(vault, newSharingKey()),
    grants: [
      {
        id: link,
        tokenHash: sharingHash(token),
        expiresAt: now + 3600000,
        box: encryptSharing(sharingReaderKeys(vault), linkKey),
      },
      {
        id: invitation,
        userId: 'recipient',
        box: encryptSharing(sharingReaderKeys(vault), newSharingKey()),
      },
    ],
    paused: false,
    writerHash: sharingHash('writer-a'),
  }
  return { record, vault, content, id, link, invitation, linkKey, token }
}

function recordPreparedSql(db: DatabaseSync) {
  const seen: string[] = []
  const original = db.prepare.bind(db)
  db.prepare = ((sql: string) => {
    seen.push(sql)
    return original(sql)
  }) as typeof db.prepare
  return {
    seen,
    restore: () => {
      db.prepare = original
    },
  }
}

it('serves metadata operations without reading full encrypted records and keeps secrets out of metadata', () => {
  const f = fixture()
  const large = makeRecord(f.artifacts.now(), 'x'.repeat(256 * 1024))
  const saved = f.store.save('owner', 0, large.record)
  const metaDump = JSON.stringify(
    f.artifacts.db.prepare('SELECT * FROM encrypted_share_metadata').all(),
  )
  for (const secret of [
    large.content.title,
    'x'.repeat(64),
    large.vault.contentKey,
    large.vault.suggestionSecret,
    large.linkKey,
    large.token,
  ])
    expect(metaDump).not.toContain(secret)

  const spy = recordPreparedSql(f.artifacts.db)
  try {
    expect(f.store.list('owner').map((item) => item.id)).toContain(large.id)
    expect(f.store.metadata(large.id).metadata.version).toBe(1)
    expect(f.store.own(large.id, 'owner').version).toBe(1)
    expect(f.store.writer(large.id, 'writer-a').metadata.generation).toBe(saved.packet.generation)
    expect(f.store.authorizeRead(large.id, large.link, undefined, large.token).version).toBe(1)
    expect(() => f.store.read(large.id, large.link, undefined, 'wrong-token')).toThrow(
      'unavailable or access not granted',
    )
    const suggestion = encryptSuggestion(
      { shareId: large.id, revision: saved.packet.revision, text: 'Fast note', name: '' },
      sharingReaderKeys(large.vault).suggestionKey,
    )
    f.store.suggest(large.id, suggestion)
    expect(f.store.suggestions(large.id, 'owner')).toHaveLength(1)
    f.store.dismiss(large.id, 'owner', suggestion.id)
    const nextPacket = encryptSharedContent(
      large.id,
      saved.packet.generation,
      { ...large.content, title: 'Updated title' },
      large.vault,
    )
    const updated = f.store.update(large.id, 'writer-a', saved.version, nextPacket)
    expect(updated.version).toBe(2)
    const paused = f.store.save('owner', updated.version, { ...updated, paused: true })
    expect(paused.version).toBe(3)
    f.store.remove(large.id, 'owner')
  } finally {
    spy.restore()
  }
  const recordReads = spy.seen.filter((sql) => /\bSELECT\b[\s\S]*\brecord\b/i.test(sql))
  expect(recordReads).toEqual([])
  expect(
    f.artifacts.db.prepare('SELECT * FROM encrypted_share_metadata WHERE id=?').get(large.id),
  ).toBeUndefined()
})

it('backfills legacy 5-column databases on startup while preserving ciphertext', () => {
  const path = tempDbPath()
  const now = Date.now()
  const first = makeRecord(now, 'Legacy first')
  const second = makeRecord(now + 1000, 'Legacy second')
  const legacyDb = new DatabaseSync(path)
  try {
    legacyDb.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
      CREATE TABLE encrypted_shares(
        id TEXT PRIMARY KEY,owner TEXT NOT NULL,source TEXT NOT NULL,record TEXT NOT NULL,bytes INTEGER NOT NULL,
        UNIQUE(owner,source));
      CREATE TABLE encrypted_suggestions(
        share TEXT NOT NULL REFERENCES encrypted_shares(id) ON DELETE CASCADE,id TEXT NOT NULL,
        body TEXT NOT NULL,created INTEGER NOT NULL,PRIMARY KEY(share,id));`)
    const insertOld = legacyDb.prepare('INSERT INTO encrypted_shares VALUES(?,?,?,?,?)')
    for (const item of [first, second]) {
      const body = JSON.stringify(item.record)
      insertOld.run(item.id, 'owner', item.record.source, body, Buffer.byteLength(body))
    }
  } finally {
    legacyDb.close()
  }

  const artifacts = new ArtifactStore(path, () => now)
  close.push(() => artifacts.db.close())
  const store = new EncryptedShareStore(artifacts)
  expect(
    Number(artifacts.db.prepare('SELECT count(*) AS n FROM encrypted_share_metadata').get()?.n),
  ).toBe(2)

  const spy = recordPreparedSql(artifacts.db)
  try {
    expect(store.list('owner').map((item) => item.id)).toEqual([second.id, first.id])
    expect(store.metadata(first.id).metadata.generation).toBe(first.record.packet.generation)
  } finally {
    spy.restore()
  }
  expect(spy.seen.filter((sql) => /\bSELECT\b[\s\S]*\brecord\b/i.test(sql))).toEqual([])

  const viewed = store.read(first.id, first.link, undefined, first.token)
  const keys = decode(sharingReaderKeysSchema, decryptSharing(viewed.box, first.linkKey))
  expect(decryptSharedContent(first.id, viewed.packet, keys)).toEqual(first.content)
})

it('prevents stale metadata when an old writer inserts, updates (even same byte length), or deletes concurrently', () => {
  const path = tempDbPath()
  const now = Date.now()
  const artifacts = new ArtifactStore(path, () => now)
  close.push(() => artifacts.db.close())
  const store = new EncryptedShareStore(artifacts)

  const s1 = makeRecord(now, 'Initial v1')
  const s3 = makeRecord(now, 'Will be deleted')
  const saved1 = store.save('owner', 0, s1.record)
  store.save('owner', 0, s3.record)

  // Separate SQLite connection running exact legacy 5-column statements (pre-prepared).
  const oldConn = new DatabaseSync(path)
  close.push(() => oldConn.close())
  oldConn.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;')
  const oldUpsert = oldConn.prepare(
    'INSERT INTO encrypted_shares VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET record=excluded.record,bytes=excluded.bytes',
  )

  // 1. Same-byte-length old writer update rotating writerHash and bumping version 1 -> 2.
  const v2: ShareRecord = {
    ...saved1,
    version: 2,
    updatedAt: saved1.updatedAt + 1,
    writerHash: sharingHash('writer-b'),
  }
  const v1Bytes = Buffer.byteLength(JSON.stringify(saved1))
  const v2Body = JSON.stringify(v2)
  expect(Buffer.byteLength(v2Body)).toBe(v1Bytes)
  oldUpsert.run(s1.id, 'owner', s1.record.source, v2Body, Buffer.byteLength(v2Body))

  // Trigger immediately invalidated metadata row for s1.
  expect(
    artifacts.db.prepare('SELECT * FROM encrypted_share_metadata WHERE id=?').get(s1.id),
  ).toBeUndefined()
  expect(() => store.writer(s1.id, 'writer-a')).toThrow('paused or revoked')
  expect(store.writer(s1.id, 'writer-b').metadata.version).toBe(2)
  expect(store.list('owner').find((item) => item.id === s1.id)?.version).toBe(2)

  // 2. Old writer update revoking link grant, pausing sharing, and replacing ciphertext (v2 -> v3).
  const v3Content = {
    kind: 'thread' as const,
    title: 'Updated by old writer',
    messages: [{ id: '1', role: 'user' as const, text: 'Fresh secret v3' }],
  }
  const v3: ShareRecord = {
    ...v2,
    version: 3,
    updatedAt: saved1.updatedAt + 2,
    paused: true,
    grants: v2.grants.filter((grant) => grant.id !== s1.link),
    packet: encryptSharedContent(s1.id, v2.packet.generation, v3Content, s1.vault),
  }
  const v3Body = JSON.stringify(v3)
  oldUpsert.run(s1.id, 'owner', s1.record.source, v3Body, Buffer.byteLength(v3Body))

  expect(() => store.read(s1.id, s1.link, undefined, s1.token)).toThrow(
    'unavailable or access not granted',
  )
  expect(() => store.writer(s1.id, 'writer-b')).toThrow('paused or revoked')
  expect(() => store.save('owner', 2, v2)).toThrow('Sharing changed')
  const viewedV3 = store.read(s1.id, s1.invitation, 'recipient')
  expect(viewedV3.version).toBe(3)
  expect(viewedV3.paused).toBe(true)
  expect(decryptSharedContent(s1.id, viewedV3.packet, sharingReaderKeys(s1.vault))).toEqual(
    v3Content,
  )

  // 3. Old writer inserts brand-new share s2 and deletes s3.
  const s2 = makeRecord(now + 10, 'Inserted by old writer')
  const s2Body = JSON.stringify(s2.record)
  oldUpsert.run(s2.id, 'owner', s2.record.source, s2Body, Buffer.byteLength(s2Body))
  oldConn.prepare('DELETE FROM encrypted_shares WHERE id=?').run(s3.id)

  expect(
    artifacts.db.prepare('SELECT * FROM encrypted_share_metadata WHERE id=?').get(s3.id),
  ).toBeUndefined()
  expect(() => store.metadata(s3.id)).toThrow('unavailable or access not granted')
  expect(store.list('owner').map((item) => item.id)).toEqual([s2.id, s1.id])
  expect(
    artifacts.db.prepare('SELECT * FROM encrypted_share_metadata WHERE id=?').get(s2.id),
  ).toBeDefined()
})

it('supports rollback to old 5-column writers and clean re-upgrade without losing encrypted data', () => {
  const path = tempDbPath()
  const now = Date.now()
  const s1 = makeRecord(now, 'Created on new version')
  const s2 = makeRecord(now + 100, 'Created while rolled back')

  // Step 1: New version creates and saves s1.
  const firstArtifacts = new ArtifactStore(path, () => now)
  try {
    const store = new EncryptedShareStore(firstArtifacts)
    store.save('owner', 0, s1.record)
  } finally {
    firstArtifacts.db.close()
  }

  // Step 2: Rollback to old version (5-column table assumptions, no metadata awareness).
  const rolledBack = new ArtifactStore(path, () => now)
  try {
    const raw = rolledBack.db
      .prepare('SELECT owner,record FROM encrypted_shares WHERE id=?')
      .get(s1.id)
    const parsed = decode(shareRecordSchema, JSON.parse(String(raw?.record)))
    expect(decryptSharedContent(s1.id, parsed.packet, sharingReaderKeys(s1.vault))).toEqual(
      s1.content,
    )
    const updatedS1: ShareRecord = { ...parsed, version: 2, paused: true }
    const updatedBody = JSON.stringify(updatedS1)
    rolledBack.db
      .prepare(
        'INSERT INTO encrypted_shares VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET record=excluded.record,bytes=excluded.bytes',
      )
      .run(s1.id, 'owner', s1.record.source, updatedBody, Buffer.byteLength(updatedBody))
    const s2Body = JSON.stringify(s2.record)
    rolledBack.db
      .prepare('INSERT INTO encrypted_shares VALUES(?,?,?,?,?)')
      .run(s2.id, 'owner', s2.record.source, s2Body, Buffer.byteLength(s2Body))
    expect(rolledBack.encryptedBytes('owner')).toBe(
      Buffer.byteLength(updatedBody) + Buffer.byteLength(s2Body),
    )
  } finally {
    rolledBack.db.close()
  }

  // Step 3: Re-upgrade to new version -> startup backfill recovers both shares accurately.
  const upgraded = new ArtifactStore(path, () => now)
  close.push(() => upgraded.db.close())
  const store = new EncryptedShareStore(upgraded)
  expect(store.list('owner').map((item) => ({ id: item.id, version: item.version }))).toEqual([
    { id: s2.id, version: 1 },
    { id: s1.id, version: 2 },
  ])
  expect(store.metadata(s1.id).metadata.paused).toBe(true)
  expect(
    decryptSharedContent(
      s2.id,
      store.read(s2.id, s2.invitation, 'recipient').packet,
      sharingReaderKeys(s2.vault),
    ),
  ).toEqual(s2.content)
})

it('recovers corrupt or pre-trigger metadata from authoritative records while preserving schema validation', () => {
  const f = fixture()

  // Corrupt summary JSON -> list() and metadata() recover and repair.
  f.artifacts.db
    .prepare('UPDATE encrypted_share_metadata SET summary=? WHERE id=?')
    .run('{not-json', f.id)
  expect(f.store.list('owner')[0]?.id).toBe(f.id)
  expect(
    JSON.parse(
      String(
        f.artifacts.db.prepare('SELECT summary FROM encrypted_share_metadata WHERE id=?').get(f.id)
          ?.summary,
      ),
    ).id,
  ).toBe(f.id)

  // Schema-invalid access JSON -> metadata() and authorizeRead() recover and repair.
  f.artifacts.db
    .prepare('UPDATE encrypted_share_metadata SET access=? WHERE id=?')
    .run('{"paused":"wrong-type"}', f.id)
  expect(f.store.authorizeRead(f.id, f.link, undefined, f.token).version).toBe(1)

  // Missing trigger recovery on restart: drop trigger, mutate record directly, reopen store.
  f.artifacts.db.exec('DROP TRIGGER encrypted_shares_metadata_update')
  const v2: ShareRecord = { ...f.saved, version: 2, paused: true }
  const v2Body = JSON.stringify(v2)
  f.artifacts.db
    .prepare('UPDATE encrypted_shares SET record=?,bytes=? WHERE id=?')
    .run(v2Body, Buffer.byteLength(v2Body), f.id)
  const restarted = new EncryptedShareStore(f.artifacts)
  expect(restarted.metadata(f.id).metadata.version).toBe(2)
  expect(restarted.metadata(f.id).metadata.paused).toBe(true)
  expect(
    Number(
      f.artifacts.db
        .prepare(
          "SELECT count(*) AS n FROM sqlite_master WHERE type='trigger' AND name='encrypted_shares_metadata_update'",
        )
        .get()?.n,
    ),
  ).toBe(1)

  // Corrupt authoritative record does not break startup backfill of healthy shares, and still fails schema validation on read.
  const badId = sharingUUID()
  const badBody = JSON.stringify({ id: badId, broken: true })
  f.artifacts.db
    .prepare('INSERT INTO encrypted_shares VALUES(?,?,?,?,?)')
    .run(badId, 'broken-owner', sharingHash('bad-source'), badBody, Buffer.byteLength(badBody))
  const restartedWithBad = new EncryptedShareStore(f.artifacts)
  expect(restartedWithBad.metadata(f.id).metadata.version).toBe(2)
  expect(
    f.artifacts.db.prepare('SELECT * FROM encrypted_share_metadata WHERE id=?').get(badId),
  ).toBeUndefined()
  expect(() => restartedWithBad.metadata(badId)).toThrow(ValidationError)
  expect(() => restartedWithBad.get(badId)).toThrow(ValidationError)
  expect(() => restartedWithBad.list('broken-owner')).toThrow(ValidationError)
})
