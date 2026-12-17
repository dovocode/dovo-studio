import { createHash } from 'node:crypto'
import { Schema } from 'effect'
import {
  decode,
  mutableStruct,
  shareRecordSchema,
  shareIndexSchema,
  sharePacketSchema,
  encryptedSuggestionSchema,
  verifySharePacket,
  type ShareRecord,
  type SharePacket,
  type EncryptedSuggestion,
} from '@dovo/protocol'
import { ArtifactStore, ShareError } from './store.js'

const digest = (value: string) => createHash('sha256').update(value).digest('hex')
const unavailable = () => new ShareError(404, 'Shared content unavailable or access not granted')

const shareAccessSchema = mutableStruct({
  signingKey: shareRecordSchema.fields.signingKey,
  generation: sharePacketSchema.fields.generation,
  grants: shareRecordSchema.fields.grants,
  writerHash: shareRecordSchema.fields.writerHash,
  paused: shareRecordSchema.fields.paused,
})

export type ShareSummary = typeof shareIndexSchema.Type
type ShareAccess = typeof shareAccessSchema.Type
export type ShareMetadata = ShareSummary & ShareAccess

const METADATA_TRIGGERS = [
  'encrypted_shares_metadata_insert',
  'encrypted_shares_metadata_update',
  'encrypted_shares_metadata_delete',
] as const

const extractSummary = (
  record: Pick<ShareSummary, 'id' | 'source' | 'kind' | 'version' | 'updatedAt' | 'ownerBox'>,
): ShareSummary => ({
  id: record.id,
  source: record.source,
  kind: record.kind,
  version: record.version,
  updatedAt: record.updatedAt,
  ownerBox: record.ownerBox,
})

const extractAccess = (record: ShareRecord): ShareAccess => ({
  signingKey: record.signingKey,
  generation: record.packet.generation,
  grants: record.grants,
  ...(record.writerHash === undefined ? {} : { writerHash: record.writerHash }),
  paused: record.paused,
})

const extractMetadata = (record: ShareRecord): ShareMetadata => ({
  ...extractSummary(record),
  ...extractAccess(record),
})

/** No content, recipient keys, prompts or titles are decrypted by the hosting service. */
export class EncryptedShareStore {
  private withTransaction<T>(fn: () => T): T {
    const db = this.artifacts.db
    db.exec('BEGIN IMMEDIATE')
    let committed = false
    try {
      const result = fn()
      db.exec('COMMIT')
      committed = true
      return result
    } catch (error) {
      if (!committed) {
        try {
          db.exec('ROLLBACK')
        } catch {
          // Ignore if SQLite already rolled back the transaction.
        }
      }
      throw error
    }
  }
  constructor(private readonly artifacts: ArtifactStore) {
    const db = artifacts.db
    db.exec('PRAGMA busy_timeout=5000;')
    this.withTransaction(() => {
      const hadTriggers =
        Number(
          db
            .prepare(
              `SELECT count(*) AS n FROM sqlite_master WHERE type='trigger' AND name IN (${METADATA_TRIGGERS.map(() => '?').join(',')})`,
            )
            .get(...METADATA_TRIGGERS)?.n,
        ) === METADATA_TRIGGERS.length
      db.exec(`CREATE TABLE IF NOT EXISTS encrypted_shares(
      id TEXT PRIMARY KEY,owner TEXT NOT NULL,source TEXT NOT NULL,record TEXT NOT NULL,bytes INTEGER NOT NULL,
      UNIQUE(owner,source));
      CREATE TABLE IF NOT EXISTS encrypted_share_metadata(
      id TEXT PRIMARY KEY REFERENCES encrypted_shares(id) ON DELETE CASCADE,
      summary TEXT NOT NULL,access TEXT NOT NULL);
      CREATE TRIGGER IF NOT EXISTS encrypted_shares_metadata_insert
      AFTER INSERT ON encrypted_shares
      BEGIN DELETE FROM encrypted_share_metadata WHERE id=NEW.id; END;
      CREATE TRIGGER IF NOT EXISTS encrypted_shares_metadata_update
      AFTER UPDATE ON encrypted_shares
      BEGIN DELETE FROM encrypted_share_metadata WHERE id IN (OLD.id,NEW.id); END;
      CREATE TRIGGER IF NOT EXISTS encrypted_shares_metadata_delete
      AFTER DELETE ON encrypted_shares
      BEGIN DELETE FROM encrypted_share_metadata WHERE id=OLD.id; END;
      CREATE TABLE IF NOT EXISTS encrypted_suggestions(
      share TEXT NOT NULL REFERENCES encrypted_shares(id) ON DELETE CASCADE,id TEXT NOT NULL,
      body TEXT NOT NULL,created INTEGER NOT NULL,PRIMARY KEY(share,id));`)
      // If any invalidation trigger was missing, rebuild metadata from authoritative encrypted_shares rows.
      if (!hadTriggers) db.exec('DELETE FROM encrypted_share_metadata')
    })
    this.backfill(8)
  }
  private writeMetadata(record: ShareRecord) {
    this.artifacts.db
      .prepare(
        'INSERT INTO encrypted_share_metadata(id,summary,access) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET summary=excluded.summary,access=excluded.access',
      )
      .run(record.id, JSON.stringify(extractSummary(record)), JSON.stringify(extractAccess(record)))
  }
  private parseSummary(rawSummary: unknown, id: string, source: string): ShareSummary | undefined {
    if (typeof rawSummary !== 'string') return undefined
    try {
      const summary = decode(shareIndexSchema, JSON.parse(rawSummary))
      if (summary.id !== id || summary.source !== source) return undefined
      return summary
    } catch {
      return undefined
    }
  }
  private parseAccess(rawAccess: unknown): ShareAccess | undefined {
    if (typeof rawAccess !== 'string') return undefined
    try {
      return decode(shareAccessSchema, JSON.parse(rawAccess))
    } catch {
      return undefined
    }
  }
  private decodeStoredRecord(id: string, source: string, rawRecord: string): ShareRecord {
    const record = decode(shareRecordSchema, JSON.parse(rawRecord))
    if (record.id !== id || record.source !== source)
      throw new Error('Invalid stored encrypted share')
    return record
  }
  private readAndBackfillInTransaction(
    id: string,
  ): { owner: string; metadata: ShareMetadata } | undefined {
    const cached = this.artifacts.db
      .prepare(
        'SELECT s.id,s.owner,s.source,m.summary,m.access FROM encrypted_shares s LEFT JOIN encrypted_share_metadata m ON m.id=s.id WHERE s.id=?',
      )
      .get(id)
    if (!cached) return undefined
    const base = decode(
      Schema.Struct({ id: Schema.String, owner: Schema.String, source: Schema.String }),
      cached,
    )
    const summary = this.parseSummary(cached.summary, base.id, base.source)
    const access = this.parseAccess(cached.access)
    if (summary && access) return { owner: base.owner, metadata: { ...summary, ...access } }
    const raw = this.artifacts.db
      .prepare('SELECT owner,source,record FROM encrypted_shares WHERE id=?')
      .get(id)
    if (!raw) return undefined
    const value = decode(
      Schema.Struct({ owner: Schema.String, source: Schema.String, record: Schema.String }),
      raw,
    )
    const record = this.decodeStoredRecord(id, value.source, value.record)
    this.writeMetadata(record)
    return { owner: value.owner, metadata: extractMetadata(record) }
  }
  private recoverMetadata(id: string, inTransaction = false) {
    if (inTransaction) return this.readAndBackfillInTransaction(id)
    return this.withTransaction(() => this.readAndBackfillInTransaction(id))
  }
  backfill(limit = 8) {
    const db = this.artifacts.db
    db.exec(
      'DELETE FROM encrypted_share_metadata WHERE id NOT IN (SELECT id FROM encrypted_shares)',
    )
    const rows = db
      .prepare(
        'SELECT s.id FROM encrypted_shares s LEFT JOIN encrypted_share_metadata m ON m.id=s.id WHERE m.id IS NULL ORDER BY s.rowid ASC LIMIT ?',
      )
      .all(limit)
    let backfilled = 0
    let failed = 0
    for (const row of rows) {
      const base = decode(Schema.Struct({ id: Schema.String }), row)
      try {
        if (this.recoverMetadata(base.id)) backfilled++
      } catch {
        failed++
      }
    }
    return { backfilled, failed }
  }
  metadata(id: string) {
    const row = this.artifacts.db
      .prepare(
        'SELECT s.id,s.owner,s.source,m.summary,m.access FROM encrypted_shares s LEFT JOIN encrypted_share_metadata m ON m.id=s.id WHERE s.id=?',
      )
      .get(id)
    if (!row) throw unavailable()
    const base = decode(
      Schema.Struct({ id: Schema.String, owner: Schema.String, source: Schema.String }),
      row,
    )
    const summary = this.parseSummary(row.summary, base.id, base.source)
    const access = this.parseAccess(row.access)
    if (summary && access) return { owner: base.owner, metadata: { ...summary, ...access } }
    const recovered = this.recoverMetadata(id)
    if (!recovered) throw unavailable()
    return recovered
  }
  get(id: string) {
    const row = this.artifacts.db
      .prepare('SELECT owner,source,record FROM encrypted_shares WHERE id=?')
      .get(id)
    if (!row) throw unavailable()
    const value = decode(
      Schema.Struct({ owner: Schema.String, source: Schema.String, record: Schema.String }),
      row,
    )
    return { owner: value.owner, record: this.decodeStoredRecord(id, value.source, value.record) }
  }
  own(id: string, owner: string) {
    const saved = this.metadata(id)
    if (saved.owner !== owner) throw unavailable()
    return saved.metadata
  }
  list(owner: string): ShareSummary[] {
    const rows = this.artifacts.db
      .prepare(
        'SELECT s.id,s.source,m.summary FROM encrypted_shares s LEFT JOIN encrypted_share_metadata m ON m.id=s.id WHERE s.owner=? ORDER BY s.rowid DESC',
      )
      .all(owner)
    const shares: ShareSummary[] = []
    for (const row of rows) {
      const base = decode(Schema.Struct({ id: Schema.String, source: Schema.String }), row)
      const summary = this.parseSummary(row.summary, base.id, base.source)
      if (summary) {
        shares.push(summary)
        continue
      }
      const recovered = this.recoverMetadata(base.id)
      if (recovered && recovered.owner === owner) shares.push(extractSummary(recovered.metadata))
    }
    return shares
  }
  save(owner: string, expectedVersion: number, input: ShareRecord) {
    const record = decode(shareRecordSchema, input)
    if (
      new Set(record.grants.map((grant) => grant.id)).size !== record.grants.length ||
      record.grants.some((grant) =>
        grant.userId || grant.organizationId
          ? !!grant.tokenHash || !!grant.expiresAt || (!!grant.userId && !!grant.organizationId)
          : !grant.tokenHash ||
            !grant.expiresAt ||
            grant.expiresAt > this.artifacts.now() + 30 * 86400000,
      )
    )
      throw new ShareError(400, 'Invalid sharing permissions')
    if (
      record.grants.filter((grant) => grant.userId || grant.organizationId).length > 100 ||
      record.grants.filter((grant) => !grant.userId && !grant.organizationId).length > 10
    )
      throw new ShareError(400, 'Sharing limit reached')
    if (!verifySharePacket(record.id, record.packet, record.signingKey))
      throw new ShareError(400, 'Invalid content signature')
    const db = this.artifacts.db
    return this.withTransaction(() => {
      const previous = this.recoverMetadata(record.id, true)
      if (previous) {
        if (previous.owner !== owner) throw unavailable()
        const saved = previous.metadata
        if (saved.version !== expectedVersion)
          throw new ShareError(409, 'Sharing changed. Refresh before trying again')
        if (
          saved.source !== record.source ||
          saved.kind !== record.kind ||
          saved.signingKey !== record.signingKey
        )
          throw new ShareError(400, 'Sharing identity cannot change')
      } else if (expectedVersion !== 0) throw unavailable()
      if (
        db
          .prepare('SELECT id FROM encrypted_shares WHERE owner=? AND source=? AND id<>?')
          .get(owner, record.source, record.id)
      )
        throw new ShareError(409, 'Sharing changed. Refresh before trying again')
      const saved = { ...record, version: expectedVersion + 1, updatedAt: this.artifacts.now() }
      const body = JSON.stringify(saved),
        bytes = Buffer.byteLength(body)
      const ownerBytes = Number(
        db
          .prepare(
            'SELECT coalesce(sum(bytes),0) AS n FROM encrypted_shares WHERE owner=? AND id<>?',
          )
          .get(owner, record.id)?.n,
      )
      const allBytes = Number(
        db
          .prepare('SELECT coalesce(sum(bytes),0) AS n FROM encrypted_shares WHERE id<>?')
          .get(record.id)?.n,
      )
      const legacyOwner = Number(
        db.prepare('SELECT coalesce(sum(bytes),0) AS n FROM publications WHERE owner=?').get(owner)
          ?.n,
      )
      const legacyTotal = Number(
        db.prepare('SELECT coalesce(sum(bytes),0) AS n FROM publications').get()?.n,
      )
      const feedsOwner = Number(
        db
          .prepare(
            'SELECT coalesce(sum(f.bytes),0) AS n FROM feeds f JOIN publications p ON p.id=f.publication WHERE p.owner=?',
          )
          .get(owner)?.n,
      )
      const feedsTotal = Number(
        db.prepare('SELECT coalesce(sum(bytes),0) AS n FROM feeds').get()?.n,
      )
      const suggestionsOwner = Number(
        db
          .prepare(
            'SELECT coalesce(sum(length(s.body)),0) AS n FROM encrypted_suggestions s JOIN encrypted_shares p ON p.id=s.share WHERE p.owner=?',
          )
          .get(owner)?.n,
      )
      const suggestionsTotal = Number(
        db.prepare('SELECT coalesce(sum(length(body)),0) AS n FROM encrypted_suggestions').get()?.n,
      )
      const count = Number(
        db
          .prepare('SELECT count(*) AS n FROM encrypted_shares WHERE owner=? AND id<>?')
          .get(owner, record.id)?.n,
      )
      if (
        bytes > 28 * 1024 * 1024 ||
        ownerBytes + legacyOwner + feedsOwner + suggestionsOwner + bytes >
          this.artifacts.accountBytes ||
        allBytes + legacyTotal + feedsTotal + suggestionsTotal + bytes >
          this.artifacts.totalBytes ||
        count >= 100
      )
        throw new ShareError(413, 'Hosted sharing storage limit reached')
      db.prepare(
        'INSERT INTO encrypted_shares(id,owner,source,record,bytes) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET record=excluded.record,bytes=excluded.bytes',
      ).run(record.id, owner, record.source, body, bytes)
      this.writeMetadata(saved)
      return saved
    })
  }
  private findGrant(
    grants: ShareRecord['grants'],
    access: string,
    user?: string,
    token?: string,
    organizations: readonly string[] = [],
  ) {
    return grants.find(
      (grant) =>
        grant.id === access &&
        (grant.userId
          ? grant.userId === user
          : grant.organizationId
            ? !!user && organizations.includes(grant.organizationId)
            : !!token &&
              grant.tokenHash === digest(token) &&
              (grant.expiresAt ?? 0) > this.artifacts.now()),
    )
  }
  authorizeRead(
    id: string,
    access: string,
    user?: string,
    token?: string,
    organizations: readonly string[] = [],
  ) {
    const { metadata } = this.metadata(id)
    const grant = this.findGrant(metadata.grants, access, user, token, organizations)
    if (!grant) throw unavailable()
    return {
      id,
      kind: metadata.kind,
      version: metadata.version,
      updatedAt: metadata.updatedAt,
      paused: metadata.paused,
      box: grant.box,
    }
  }
  read(
    id: string,
    access: string,
    user?: string,
    token?: string,
    organizations: readonly string[] = [],
  ) {
    this.authorizeRead(id, access, user, token, organizations)
    const record = this.get(id).record
    const grant = this.findGrant(record.grants, access, user, token, organizations)
    if (!grant) throw unavailable()
    return {
      id,
      kind: record.kind,
      version: record.version,
      updatedAt: record.updatedAt,
      paused: record.paused,
      packet: record.packet,
      box: grant.box,
    }
  }
  writer(id: string, token: string) {
    const saved = this.metadata(id)
    if (
      !saved.metadata.writerHash ||
      saved.metadata.writerHash !== digest(token) ||
      saved.metadata.paused
    )
      throw new ShareError(401, 'Sharing updates are paused or revoked')
    return saved
  }
  update(id: string, token: string, expectedVersion: number, packet: SharePacket) {
    const saved = this.writer(id, token)
    if (packet.generation !== saved.metadata.generation)
      throw new ShareError(409, 'Sharing keys changed')
    const { generation: _generation, ...fields } = saved.metadata
    return this.save(saved.owner, expectedVersion, { ...fields, packet })
  }
  suggest(id: string, value: EncryptedSuggestion) {
    const input = decode(encryptedSuggestionSchema, value)
    const body = JSON.stringify(input)
    const bodyBytes = Buffer.byteLength(body)
    if (bodyBytes > 100000) throw new ShareError(413, 'Suggestion is too large')
    this.withTransaction(() => {
      const recovered = this.recoverMetadata(id, true)
      if (!recovered) throw unavailable()
      const { metadata, owner } = recovered
      if (metadata.kind !== 'thread' && metadata.kind !== 'brief')
        throw new ShareError(400, 'Only threads and Briefs accept suggestions')
      const previous = this.artifacts.db
        .prepare('SELECT body FROM encrypted_suggestions WHERE share=? AND id=?')
        .get(id, input.id)
      if (previous) {
        if (previous.body !== body) throw new ShareError(409, 'Suggestion already exists')
        return
      }
      const count = Number(
        this.artifacts.db
          .prepare('SELECT count(*) AS n FROM encrypted_suggestions WHERE share=?')
          .get(id)?.n,
      )
      if (count >= 100) throw new ShareError(429, 'The suggestion inbox is full')
      const legacyOwner = Number(
        this.artifacts.db
          .prepare('SELECT coalesce(sum(bytes),0) AS n FROM publications WHERE owner=?')
          .get(owner)?.n,
      )
      const legacyTotal = Number(
        this.artifacts.db.prepare('SELECT coalesce(sum(bytes),0) AS n FROM publications').get()?.n,
      )
      const feedsOwner = Number(
        this.artifacts.db
          .prepare(
            'SELECT coalesce(sum(f.bytes),0) AS n FROM feeds f JOIN publications p ON p.id=f.publication WHERE p.owner=?',
          )
          .get(owner)?.n,
      )
      const feedsTotal = Number(
        this.artifacts.db.prepare('SELECT coalesce(sum(bytes),0) AS n FROM feeds').get()?.n,
      )
      if (
        legacyOwner + feedsOwner + this.artifacts.encryptedBytes(owner) + bodyBytes >
          this.artifacts.accountBytes ||
        legacyTotal + feedsTotal + this.artifacts.encryptedBytes() + bodyBytes >
          this.artifacts.totalBytes
      )
        throw new ShareError(413, 'Hosted sharing storage limit reached')
      this.artifacts.db
        .prepare('INSERT INTO encrypted_suggestions VALUES(?,?,?,?)')
        .run(id, input.id, body, this.artifacts.now())
    })
  }
  suggestions(id: string, owner: string) {
    this.own(id, owner)
    return this.artifacts.db
      .prepare('SELECT body FROM encrypted_suggestions WHERE share=? ORDER BY created')
      .all(id)
      .map((row) =>
        decode(
          encryptedSuggestionSchema,
          JSON.parse(decode(Schema.Struct({ body: Schema.String }), row).body),
        ),
      )
  }
  dismiss(id: string, owner: string, suggestion: string) {
    this.own(id, owner)
    this.artifacts.db
      .prepare('DELETE FROM encrypted_suggestions WHERE share=? AND id=?')
      .run(id, suggestion)
  }
  remove(id: string, owner: string) {
    this.own(id, owner)
    this.artifacts.db.prepare('DELETE FROM encrypted_shares WHERE id=?').run(id)
  }
  owners() {
    return this.artifacts.db
      .prepare('SELECT DISTINCT owner FROM encrypted_shares')
      .all()
      .map((row) => String(row.owner))
  }
  removeOwner(owner: string) {
    this.artifacts.db.prepare('DELETE FROM encrypted_shares WHERE owner=?').run(owner)
  }
}
