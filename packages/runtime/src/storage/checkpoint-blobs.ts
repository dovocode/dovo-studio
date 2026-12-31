import type Database from 'better-sqlite3'
import { createHash } from 'node:crypto'
import {
  decode,
  mutableArray,
  mutableStruct,
  turnSchema,
  type ChangedFile,
  type TaskTurn,
} from '@dovo/protocol'
import { Schema } from 'effect'
import {
  compressFramedBlob,
  compressText,
  decompressFramedBlob,
  decompressText,
  storedTextSchema,
} from './compression.js'
import {
  checkpointBlobStorageKey,
  openBlobStoreForDatabase,
  type FileBlobStore,
} from './blob-store.js'

const EMPTY_BLOB = Buffer.alloc(0)
const MIN_EXTERNAL_BYTES = 256
const MAX_DICTIONARY_BYTES = 2 * 1024 * 1024
const MAX_BASE_CACHE_ENTRIES = 64
const MAX_BASE_CACHE_BYTES = 16 * 1024 * 1024

interface StoredFileRef {
  b?: string
  a?: string
  d?: string
}

interface StoredTurnRefs {
  f?: Record<string, StoredFileRef>
  l?: Record<string, Record<string, StoredFileRef>>
}

const blobRowSchema = mutableStruct({
  hash: Schema.String,
  base_hash: Schema.NullOr(Schema.String),
  data: Schema.instanceOf(Buffer),
})

const baseRowSchema = mutableStruct({
  hash: Schema.String,
  data: Schema.instanceOf(Buffer),
})

const turnRefRowSchema = mutableStruct({
  turn_id: Schema.String,
  refs: storedTextSchema,
})

function collectHashesFromRefs(refs: StoredTurnRefs, target: Set<string>) {
  if (refs.f) {
    for (const entry of Object.values(refs.f)) {
      if (entry.b) target.add(entry.b)
      if (entry.a) target.add(entry.a)
      if (entry.d) target.add(entry.d)
    }
  }
  if (refs.l) {
    for (const linkMap of Object.values(refs.l)) {
      for (const entry of Object.values(linkMap)) {
        if (entry.b) target.add(entry.b)
        if (entry.a) target.add(entry.a)
        if (entry.d) target.add(entry.d)
      }
    }
  }
}

function parseRefs(raw: string | Buffer): StoredTurnRefs {
  return JSON.parse(decompressText(raw)) as StoredTurnRefs
}

/** Content-addressed, 1-hop zstd-dictionary store for `TaskTurn.checkpoint` file bodies.
 * Leaves `conversation_items.value` as valid `turnSchema` JSON while moving large `before`,
 * `after`, and `diskContents` strings out of `conversation_items` so history queries stay tiny
 * and multi-turn edits to the same file share a single base dictionary blob. */
export class CheckpointBlobs {
  private readonly hasTables: boolean
  private readonly blobCache = new Map<string, Buffer>()
  private blobCacheBytes = 0
  private readonly pathBaseCache = new Map<string, { hash: string; buf: Buffer }>()
  private readonly knownHashes = new Set<string>()

  private hasBlobStmt?: Database.Statement
  private findPathBaseStmt?: Database.Statement
  private insertBlobStmt?: Database.Statement
  private upsertRefsStmt?: Database.Statement
  private deleteRefsStmt?: Database.Statement
  private deleteTaskRefsStmt?: Database.Statement
  private readTurnRefsStmt?: Database.Statement
  private readManyTurnRefsStmt?: Database.Statement
  private readBlobsByHashStmt?: Database.Statement

  constructor(
    private readonly db: Database.Database,
    private readonly blobStore: FileBlobStore | undefined = openBlobStoreForDatabase(db),
  ) {
    if (!db.readonly) {
      db.exec(`CREATE TABLE IF NOT EXISTS checkpoint_blobs (
        hash TEXT PRIMARY KEY,
        base_hash TEXT,
        path_hint TEXT,
        data BLOB NOT NULL
      );
      CREATE INDEX IF NOT EXISTS checkpoint_blobs_path_base
        ON checkpoint_blobs(path_hint)
        WHERE base_hash IS NULL AND path_hint IS NOT NULL;
      CREATE INDEX IF NOT EXISTS checkpoint_blobs_base
        ON checkpoint_blobs(base_hash)
        WHERE base_hash IS NOT NULL;
      CREATE TABLE IF NOT EXISTS checkpoint_turn_files (
        task_id TEXT NOT NULL,
        turn_id TEXT NOT NULL,
        refs TEXT NOT NULL,
        PRIMARY KEY (task_id, turn_id)
      );`)
      this.hasTables = true
    } else {
      this.hasTables = !!db
        .prepare(
          "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'checkpoint_turn_files'",
        )
        .get()
    }
  }

  private rememberBlob(hash: string, buf: Buffer) {
    if (buf.length > MAX_DICTIONARY_BYTES) return
    const existing = this.blobCache.get(hash)
    if (existing) {
      this.blobCache.delete(hash)
      this.blobCache.set(hash, existing)
      return
    }
    this.blobCache.set(hash, buf)
    this.blobCacheBytes += buf.length
    while (
      this.blobCache.size > MAX_BASE_CACHE_ENTRIES ||
      this.blobCacheBytes > MAX_BASE_CACHE_BYTES
    ) {
      const oldest = this.blobCache.entries().next().value as [string, Buffer] | undefined
      if (!oldest) break
      this.blobCache.delete(oldest[0])
      this.blobCacheBytes -= oldest[1].length
    }
  }

  private rememberPathBase(pathHint: string, hash: string, buf: Buffer) {
    if (!pathHint || buf.length > MAX_DICTIONARY_BYTES) return
    this.pathBaseCache.delete(pathHint)
    this.pathBaseCache.set(pathHint, { hash, buf })
    if (this.pathBaseCache.size > MAX_BASE_CACHE_ENTRIES) {
      const oldest = this.pathBaseCache.keys().next().value
      if (oldest !== undefined) this.pathBaseCache.delete(oldest)
    }
  }

  private readBlobBytes(hash: string, baseHash: string | null, inlineData: Buffer): Buffer {
    if (inlineData.length > 0) return inlineData
    if (this.blobStore) {
      const key = checkpointBlobStorageKey(hash, baseHash)
      const bytes = this.blobStore.get(key)
      if (bytes) return bytes
    }
    throw new Error(
      `Checkpoint blob ${hash} is missing from storage. Restore the runtime database from a backup before continuing.`,
    )
  }

  private findBaseForPath(pathHint: string): { hash: string; buf: Buffer } | undefined {
    if (!pathHint) return undefined
    const cached = this.pathBaseCache.get(pathHint)
    if (cached) {
      this.pathBaseCache.delete(pathHint)
      this.pathBaseCache.set(pathHint, cached)
      return cached
    }
    const stmt = (this.findPathBaseStmt ??= this.db.prepare(
      'SELECT hash, data FROM checkpoint_blobs WHERE path_hint = ? AND base_hash IS NULL LIMIT 1',
    ))
    const row = stmt.get(pathHint)
    if (!row) return undefined
    const parsed = decode(baseRowSchema, row)
    const buf = decompressFramedBlob(this.readBlobBytes(parsed.hash, null, parsed.data))
    if (buf.length > MAX_DICTIONARY_BYTES) return undefined
    this.rememberBlob(parsed.hash, buf)
    this.rememberPathBase(pathHint, parsed.hash, buf)
    return { hash: parsed.hash, buf }
  }

  private storeText(pathHint: string, text: string): string {
    const buf = Buffer.from(text, 'utf8')
    const hash = createHash('sha256').update(buf).digest('base64url')
    if (this.knownHashes.has(hash)) return hash
    const hasStmt = (this.hasBlobStmt ??= this.db.prepare(
      'SELECT 1 FROM checkpoint_blobs WHERE hash = ?',
    ))
    if (hasStmt.get(hash)) {
      if (this.knownHashes.size > 50_000) this.knownHashes.clear()
      this.knownHashes.add(hash)
      return hash
    }
    const canBeDictionary = buf.length <= MAX_DICTIONARY_BYTES
    const base = canBeDictionary ? this.findBaseForPath(pathHint) : undefined
    const { encoded, usedDictionary } = compressFramedBlob(buf, base?.buf)
    const insertStmt = (this.insertBlobStmt ??= this.db.prepare(
      'INSERT OR IGNORE INTO checkpoint_blobs (hash, base_hash, path_hint, data) VALUES (?, ?, ?, ?)',
    ))
    const baseHash = usedDictionary && base ? base.hash : null
    let storedData: Buffer = encoded
    if (this.blobStore) {
      this.blobStore.put(checkpointBlobStorageKey(hash, baseHash), encoded)
      storedData = EMPTY_BLOB
    }
    if (baseHash) {
      insertStmt.run(hash, baseHash, null, storedData)
    } else {
      const hint = canBeDictionary && pathHint ? pathHint : null
      insertStmt.run(hash, null, hint, storedData)
      if (!base && hint) this.rememberPathBase(hint, hash, buf)
    }
    this.rememberBlob(hash, buf)
    if (this.knownHashes.size > 50_000) this.knownHashes.clear()
    this.knownHashes.add(hash)
    return hash
  }

  private stripFiles(files: readonly ChangedFile[]): {
    files: ChangedFile[]
    refs?: Record<string, StoredFileRef>
  } {
    let refs: Record<string, StoredFileRef> | undefined
    let changed = false
    const stripped = files.map((file, index): ChangedFile => {
      const externalBefore = file.before.length >= MIN_EXTERNAL_BYTES
      const externalAfter = file.after.length >= MIN_EXTERNAL_BYTES
      const externalDisk =
        typeof file.diskContents === 'string' && file.diskContents.length >= MIN_EXTERNAL_BYTES
      if (!externalBefore && !externalAfter && !externalDisk) return file
      const entry: StoredFileRef = {}
      if (externalBefore) entry.b = this.storeText(file.path, file.before)
      if (externalAfter) entry.a = this.storeText(file.path, file.after)
      if (externalDisk && file.diskContents !== undefined)
        entry.d = this.storeText(file.path, file.diskContents)
      refs ??= {}
      refs[String(index)] = entry
      changed = true
      return {
        ...file,
        ...(externalBefore ? { before: '' } : {}),
        ...(externalAfter ? { after: '' } : {}),
        ...(externalDisk ? { diskContents: '' } : {}),
      }
    })
    return { files: changed ? stripped : (files as ChangedFile[]), refs }
  }

  /** Externalizes large checkpoint file contents into `checkpoint_blobs` and records their
   * hashes in `checkpoint_turn_files`. Returns a valid `TaskTurn` ready for `conversation_items`. */
  externalizeTurn(taskId: string, turn: TaskTurn): TaskTurn {
    if (!this.hasTables || this.db.readonly) return turn
    const checkpoint = turn.checkpoint
    if (!checkpoint) {
      this.deleteTurn(taskId, turn.id)
      return turn
    }
    const refs: StoredTurnRefs = {}
    const main = this.stripFiles(checkpoint.files)
    if (main.refs) refs.f = main.refs

    let linkedChanged = false
    const linked = checkpoint.linked?.map((link, linkIndex) => {
      const stripped = this.stripFiles(link.files)
      if (stripped.refs) {
        refs.l ??= {}
        refs.l[String(linkIndex)] = stripped.refs
        linkedChanged = true
        return { ...link, files: stripped.files }
      }
      return link
    })

    if (!refs.f && !refs.l) {
      this.deleteTurn(taskId, turn.id)
      return turn
    }

    const upsert = (this.upsertRefsStmt ??= this.db.prepare(
      `INSERT INTO checkpoint_turn_files (task_id, turn_id, refs) VALUES (?, ?, ?)
      ON CONFLICT(task_id, turn_id) DO UPDATE SET refs = excluded.refs`,
    ))
    upsert.run(taskId, turn.id, compressText(JSON.stringify(refs), 512))
    return {
      ...turn,
      checkpoint: {
        ...checkpoint,
        ...(main.refs ? { files: main.files } : {}),
        ...(linkedChanged && linked ? { linked } : {}),
      },
    }
  }

  deleteTurn(taskId: string, turnId: string) {
    if (!this.hasTables || this.db.readonly) return
    ;(this.deleteRefsStmt ??= this.db.prepare(
      'DELETE FROM checkpoint_turn_files WHERE task_id = ? AND turn_id = ?',
    )).run(taskId, turnId)
  }

  deleteTask(taskId: string) {
    if (!this.hasTables || this.db.readonly) return
    ;(this.deleteTaskRefsStmt ??= this.db.prepare(
      'DELETE FROM checkpoint_turn_files WHERE task_id = ?',
    )).run(taskId)
  }

  clearRefs() {
    if (!this.hasTables || this.db.readonly) return
    this.db.prepare('DELETE FROM checkpoint_turn_files').run()
  }

  private resolveBlobs(hashes: ReadonlySet<string>): Map<string, string> {
    const resolved = new Map<string, string>()
    if (!hashes.size) return resolved
    const missing: string[] = []
    for (const hash of hashes) {
      const cached = this.blobCache.get(hash)
      if (cached) {
        resolved.set(hash, cached.toString('utf8'))
      } else {
        missing.push(hash)
      }
    }
    if (!missing.length) return resolved
    const readStmt = (this.readBlobsByHashStmt ??= this.db.prepare(
      'SELECT hash, base_hash, data FROM checkpoint_blobs WHERE hash IN (SELECT value FROM json_each(?))',
    ))
    const rows = decode(mutableArray(blobRowSchema), readStmt.all(JSON.stringify(missing)))
    const rowsByHash = new Map(rows.map((row) => [row.hash, row]))
    // Pin any cached base dictionaries locally before `rememberBlob` can evict LRU entries.
    const baseBuffers = new Map<string, Buffer>()
    const neededBases = new Set<string>()
    for (const row of rows) {
      if (!row.base_hash) continue
      const cached = this.blobCache.get(row.base_hash)
      if (cached) {
        baseBuffers.set(row.base_hash, cached)
      } else if (!rowsByHash.has(row.base_hash)) {
        neededBases.add(row.base_hash)
      }
    }
    for (const row of rows) {
      if (row.base_hash === null) {
        const buf = decompressFramedBlob(this.readBlobBytes(row.hash, null, row.data))
        this.rememberBlob(row.hash, buf)
        baseBuffers.set(row.hash, buf)
        resolved.set(row.hash, buf.toString('utf8'))
      }
    }
    if (neededBases.size) {
      const baseRows = decode(
        mutableArray(blobRowSchema),
        readStmt.all(JSON.stringify([...neededBases])),
      )
      for (const row of baseRows) {
        const buf = decompressFramedBlob(this.readBlobBytes(row.hash, null, row.data))
        this.rememberBlob(row.hash, buf)
        baseBuffers.set(row.hash, buf)
      }
    }
    for (const row of rows) {
      if (row.base_hash === null) continue
      const dict = baseBuffers.get(row.base_hash) ?? this.blobCache.get(row.base_hash)
      if (!dict) {
        throw new Error(
          `Checkpoint base blob ${row.base_hash} is missing. Restore the runtime database from a backup before continuing.`,
        )
      }
      const buf = decompressFramedBlob(this.readBlobBytes(row.hash, row.base_hash, row.data), dict)
      this.rememberBlob(row.hash, buf)
      resolved.set(row.hash, buf.toString('utf8'))
    }
    for (const hash of missing) {
      if (!resolved.has(hash)) {
        throw new Error(
          `Checkpoint blob ${hash} is missing. Restore the runtime database from a backup before continuing.`,
        )
      }
    }
    return resolved
  }

  private applyRefs(
    turn: TaskTurn,
    refs: StoredTurnRefs,
    blobs: ReadonlyMap<string, string>,
  ): TaskTurn {
    const checkpoint = turn.checkpoint
    if (!checkpoint) return turn
    const hydrateList = (
      files: readonly ChangedFile[],
      fileRefs: Record<string, StoredFileRef> | undefined,
    ): ChangedFile[] => {
      if (!fileRefs) return files as ChangedFile[]
      return files.map((file, index) => {
        const entry = fileRefs[String(index)]
        if (!entry) return file
        return {
          ...file,
          ...(entry.b !== undefined ? { before: blobs.get(entry.b) ?? file.before } : {}),
          ...(entry.a !== undefined ? { after: blobs.get(entry.a) ?? file.after } : {}),
          ...(entry.d !== undefined
            ? { diskContents: blobs.get(entry.d) ?? file.diskContents }
            : {}),
        }
      })
    }
    const files = hydrateList(checkpoint.files, refs.f)
    const linked =
      refs.l && checkpoint.linked
        ? checkpoint.linked.map((link, linkIndex) => {
            const linkRefs = refs.l?.[String(linkIndex)]
            return linkRefs ? { ...link, files: hydrateList(link.files, linkRefs) } : link
          })
        : checkpoint.linked
    return {
      ...turn,
      checkpoint: {
        ...checkpoint,
        files,
        ...(linked !== undefined ? { linked } : {}),
      },
    }
  }

  hydrateTurn(taskId: string, turn: TaskTurn): TaskTurn {
    if (!this.hasTables || !turn.checkpoint) return turn
    const row = (this.readTurnRefsStmt ??= this.db.prepare(
      'SELECT turn_id, refs FROM checkpoint_turn_files WHERE task_id = ? AND turn_id = ?',
    )).get(taskId, turn.id)
    if (!row) return turn
    const parsed = parseRefs(decode(turnRefRowSchema, row).refs)
    const hashes = new Set<string>()
    collectHashesFromRefs(parsed, hashes)
    if (!hashes.size) return turn
    const blobs = this.resolveBlobs(hashes)
    return this.applyRefs(turn, parsed, blobs)
  }

  hydrateTurns(taskId: string, turns: readonly TaskTurn[]): TaskTurn[] {
    if (!this.hasTables || !turns.length) return turns as TaskTurn[]
    const withCheckpoints = turns.filter((turn) => !!turn.checkpoint)
    if (!withCheckpoints.length) return turns as TaskTurn[]
    const stmt = (this.readManyTurnRefsStmt ??= this.db.prepare(
      'SELECT turn_id, refs FROM checkpoint_turn_files WHERE task_id = ? AND turn_id IN (SELECT value FROM json_each(?))',
    ))
    const rows = decode(
      mutableArray(turnRefRowSchema),
      stmt.all(taskId, JSON.stringify(withCheckpoints.map((turn) => turn.id))),
    )
    if (!rows.length) return turns as TaskTurn[]
    const refsByTurn = new Map<string, StoredTurnRefs>()
    const hashes = new Set<string>()
    for (const row of rows) {
      const parsed = parseRefs(row.refs)
      refsByTurn.set(row.turn_id, parsed)
      collectHashesFromRefs(parsed, hashes)
    }
    if (!hashes.size) return turns as TaskTurn[]
    const blobs = this.resolveBlobs(hashes)
    return turns.map((turn) => {
      const refs = refsByTurn.get(turn.id)
      return refs ? this.applyRefs(turn, refs, blobs) : turn
    })
  }

  /** Migrates legacy inline checkpoint text in `conversation_items` into `checkpoint_blobs`.
   * Resumable and crash-safe: already-migrated rows have `checkpoint_turn_files` entries. */
  migrateInlineTurns(options: { maxTurns?: number; batchSize?: number; afterRowId?: number } = {}) {
    if (!this.hasTables || this.db.readonly)
      return { migrated: 0, lastRowId: options.afterRowId ?? 0, done: true }
    const maxTurns = options.maxTurns ?? Infinity
    const batchSize = Math.max(1, Math.min(options.batchSize ?? 200, maxTurns))
    const selectStmt = this.db.prepare(`
      SELECT rowid AS row, task_id, item_id, value
      FROM conversation_items AS item
      WHERE rowid > ? AND kind = 'turn' AND octet_length(value) >= 1024
        AND instr(value, '"checkpoint"') > 0
        AND NOT EXISTS (
          SELECT 1 FROM checkpoint_turn_files AS ref
          WHERE ref.task_id = item.task_id AND ref.turn_id = item.item_id
        )
      ORDER BY rowid ASC
      LIMIT ?
    `)
    const updateStmt = this.db.prepare(
      "UPDATE conversation_items SET value = ? WHERE task_id = ? AND kind = 'turn' AND item_id = ?",
    )
    let afterRowId = options.afterRowId ?? 0
    let migrated = 0
    let done = false
    while (migrated < maxTurns) {
      const limit = Math.min(batchSize, maxTurns - migrated)
      const rows = selectStmt.all(afterRowId, limit) as Array<{
        row: number
        task_id: string
        item_id: string
        value: string
      }>
      if (!rows.length) {
        done = true
        break
      }
      this.db.transaction(() => {
        for (const row of rows) {
          afterRowId = row.row
          let parsed: TaskTurn
          try {
            parsed = decode(turnSchema, JSON.parse(row.value))
          } catch {
            continue
          }
          const compacted = this.externalizeTurn(row.task_id, parsed)
          if (compacted !== parsed) {
            updateStmt.run(JSON.stringify(compacted), row.task_id, row.item_id)
            migrated++
          }
        }
      })()
      if (rows.length < limit) {
        done = true
        break
      }
    }
    return { migrated, lastRowId: afterRowId, done }
  }

  /** Moves inline `checkpoint_blobs.data` bytes into the external `FileBlobStore` so SQLite stays small. */
  migrateInlineBlobsToStore(options: { maxBlobs?: number; batchSize?: number } = {}) {
    if (!this.hasTables || !this.blobStore || this.db.readonly) {
      return { migrated: 0, done: true }
    }
    const maxBlobs = options.maxBlobs ?? Infinity
    const batchSize = Math.max(1, Math.min(options.batchSize ?? 250, maxBlobs))
    const selectStmt = this.db.prepare(
      'SELECT rowid AS row, hash, base_hash, data FROM checkpoint_blobs WHERE rowid > ? AND octet_length(data) > 0 ORDER BY rowid ASC LIMIT ?',
    )
    const clearStmt = this.db.prepare('UPDATE checkpoint_blobs SET data = ? WHERE hash = ?')
    let afterRowId = 0
    let migrated = 0
    let done = false
    while (migrated < maxBlobs) {
      const limit = Math.min(batchSize, maxBlobs - migrated)
      const rows = selectStmt.all(afterRowId, limit) as Array<{
        row: number
        hash: string
        base_hash: string | null
        data: Buffer
      }>
      if (!rows.length) {
        done = true
        break
      }
      for (const row of rows) {
        const bytes = Buffer.isBuffer(row.data) ? row.data : Buffer.from(row.data)
        this.blobStore.put(checkpointBlobStorageKey(row.hash, row.base_hash), bytes)
      }
      this.db.transaction(() => {
        for (const row of rows) {
          afterRowId = row.row
          clearStmt.run(EMPTY_BLOB, row.hash)
          migrated++
        }
      })()
      if (rows.length < limit) {
        done = true
        break
      }
    }
    return { migrated, done }
  }

  /** Garbage-collects orphaned turn refs and unreferenced blobs in one atomic transaction. */
  pruneUnreferenced() {
    if (!this.hasTables || this.db.readonly) return { removedRefs: 0, removedBlobs: 0 }
    this.knownHashes.clear()
    this.pathBaseCache.clear()
    this.blobCache.clear()
    this.blobCacheBytes = 0
    return this.db.transaction(() => {
      const removedRefs = this.db
        .prepare(
          `DELETE FROM checkpoint_turn_files
          WHERE NOT EXISTS (
            SELECT 1 FROM conversation_items AS item
            WHERE item.task_id = checkpoint_turn_files.task_id
              AND item.kind = 'turn'
              AND item.item_id = checkpoint_turn_files.turn_id
          )`,
        )
        .run().changes

      const live = new Set<string>()
      for (const row of this.db
        .prepare('SELECT refs FROM checkpoint_turn_files')
        .iterate() as Iterable<{
        refs: string | Buffer
      }>) {
        try {
          collectHashesFromRefs(parseRefs(row.refs), live)
        } catch {
          // Preserve blobs if a refs row cannot be parsed.
          return { removedRefs, removedBlobs: 0 }
        }
      }

      this.db.exec(
        'CREATE TEMP TABLE IF NOT EXISTS _live_checkpoint_hashes (hash TEXT PRIMARY KEY); DELETE FROM _live_checkpoint_hashes;',
      )
      const insertLive = this.db.prepare('INSERT OR IGNORE INTO _live_checkpoint_hashes VALUES (?)')
      for (const hash of live) insertLive.run(hash)

      // Delete unreferenced delta blobs first, then standalone bases not pinned by any delta.
      const removedDeltas = this.db
        .prepare(
          `DELETE FROM checkpoint_blobs
          WHERE base_hash IS NOT NULL
            AND hash NOT IN (SELECT hash FROM _live_checkpoint_hashes)`,
        )
        .run().changes
      const removedBases = this.db
        .prepare(
          `DELETE FROM checkpoint_blobs
          WHERE base_hash IS NULL
            AND hash NOT IN (SELECT hash FROM _live_checkpoint_hashes)
            AND hash NOT IN (SELECT base_hash FROM checkpoint_blobs WHERE base_hash IS NOT NULL)`,
        )
        .run().changes

      this.db.exec('DROP TABLE IF EXISTS _live_checkpoint_hashes')
      return { removedRefs, removedBlobs: removedDeltas + removedBases }
    })()
  }
}

/** Verifies every hash referenced by `checkpoint_turn_files` resolves cleanly in `checkpoint_blobs`
 * (and in `blobStore` when externalized). */
export function verifyCheckpointBlobs(
  db: Database.Database,
  blobStore: FileBlobStore | undefined = openBlobStoreForDatabase(db),
): string[] {
  const issues: string[] = []
  const hasTable = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'checkpoint_turn_files'")
    .get()
  if (!hasTable) return issues
  const hasBlobTable = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'checkpoint_blobs'")
    .get()
  if (!hasBlobTable) {
    issues.push('checkpoint_turn_files exists without checkpoint_blobs table')
    return issues
  }
  const blobMeta = new Map<string, { baseHash: string | null; inlineLen: number }>()
  for (const row of db
    .prepare('SELECT hash, base_hash, octet_length(data) AS len FROM checkpoint_blobs')
    .iterate() as Iterable<{
    hash: string
    base_hash: string | null
    len: number
  }>) {
    blobMeta.set(row.hash, { baseHash: row.base_hash, inlineLen: Number(row.len) })
  }
  for (const [hash, meta] of blobMeta) {
    if (meta.baseHash !== null) {
      const baseMeta = blobMeta.get(meta.baseHash)
      if (!baseMeta) {
        issues.push(`checkpoint blob ${hash} references missing base blob ${meta.baseHash}`)
      } else if (baseMeta.baseHash !== null) {
        issues.push(`checkpoint blob ${hash} chains through non-base blob ${meta.baseHash}`)
      }
    }
    if (meta.inlineLen === 0) {
      const key = checkpointBlobStorageKey(hash, meta.baseHash)
      if (!blobStore || !blobStore.has(key)) {
        issues.push(`checkpoint blob ${hash} is missing from blobs store`)
      }
    }
  }
  for (const row of db
    .prepare('SELECT task_id, turn_id, refs FROM checkpoint_turn_files')
    .iterate() as Iterable<{ task_id: string; turn_id: string; refs: string | Buffer }>) {
    let refs: StoredTurnRefs
    try {
      refs = parseRefs(row.refs)
    } catch {
      issues.push(`${row.task_id}/${row.turn_id}: unreadable checkpoint_turn_files refs`)
      continue
    }
    const hashes = new Set<string>()
    collectHashesFromRefs(refs, hashes)
    for (const hash of hashes) {
      if (!blobMeta.has(hash)) {
        issues.push(`${row.task_id}/${row.turn_id}: missing checkpoint blob ${hash}`)
      }
    }
  }
  return issues
}
