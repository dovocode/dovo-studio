import Database from 'better-sqlite3'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'

const HASH_RE = /^[A-Za-z0-9_-]{16,128}$/
const BACKUP_FILE_RE = /^runtime-(?:backup|before)-.*\.sqlite$/
const MAX_KNOWN_HASHES = 100_000
const DEFAULT_GC_GRACE_MS = 10 * 60 * 1000

let tempCounter = 0

function assertValidHash(hash: string) {
  if (!HASH_RE.test(hash)) {
    throw new Error(`Invalid content-addressed blob hash: ${hash}`)
  }
}

export function blobsDirectoryForDatabase(coreDbPath: string): string {
  return join(dirname(resolve(coreDbPath)), 'blobs')
}

/** Storage key for a `checkpoint_blobs` entry in `FileBlobStore`.
 * Standalone blobs (`baseHash == null`) use their plain content SHA-256 hash so attachments,
 * artifacts, and standalone checkpoints deduplicate across tables. Dictionary-compressed delta
 * blobs include both `hash` and `baseHash` so they never collide with standalone blobs or
 * historical backups referencing a different base dictionary. */
export function checkpointBlobStorageKey(hash: string, baseHash: string | null): string {
  return baseHash ? `d_${hash}_${baseHash}` : hash
}

export interface BlobFileInfo {
  hash: string
  path: string
  size: number
  mtimeMs: number
}

export interface BlobStoreStats {
  files: number
  bytes: number
}

/** Sharded, immutable content-addressed filesystem blob store (`<blobsDir>/<aa>/<bb>/<hash>.dz`).
 * Each file stores already-framed/compressed bytes keyed by the SHA-256 base64url digest of the
 * uncompressed content. Writes use temp-file + atomic rename so readers never see partial files. */
export class FileBlobStore {
  private readonly knownPresent = new Set<string>()
  private readonly ensuredDirs = new Set<string>()

  constructor(readonly rootDir: string) {
    this.rootDir = resolve(rootDir)
  }

  pathFor(hash: string): string {
    assertValidHash(hash)
    return join(this.rootDir, hash.slice(0, 2), hash.slice(2, 4), `${hash}.dz`)
  }

  has(hash: string): boolean {
    assertValidHash(hash)
    if (this.knownPresent.has(hash)) return true
    const present = existsSync(this.pathFor(hash))
    if (present) this.remember(hash)
    return present
  }

  get(hash: string): Buffer | undefined {
    assertValidHash(hash)
    const target = this.pathFor(hash)
    try {
      const data = readFileSync(target)
      this.remember(hash)
      return data
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
        this.knownPresent.delete(hash)
        return undefined
      }
      throw error
    }
  }

  /** Atomically writes `encoded` for `hash` if not already present. Returns true if a new file was written. */
  put(hash: string, encoded: Buffer): boolean {
    assertValidHash(hash)
    if (this.has(hash)) return false
    const target = this.pathFor(hash)
    const shardDir = dirname(target)
    if (!this.ensuredDirs.has(shardDir)) {
      mkdirSync(shardDir, { recursive: true, mode: 0o700 })
      this.ensuredDirs.add(shardDir)
    }
    const temp = `${target}.${process.pid}.${++tempCounter}.tmp`
    try {
      writeFileSync(temp, encoded, { mode: 0o600 })
      renameSync(temp, target)
      this.remember(hash)
      return true
    } catch (error) {
      try {
        unlinkSync(temp)
      } catch {
        // Ignore cleanup errors for temp file.
      }
      if (existsSync(target)) {
        this.remember(hash)
        return false
      }
      throw error
    }
  }

  /** Copies `hash` into `destination` if present here and missing there. Returns true if copied. */
  copyTo(hash: string, destination: FileBlobStore): boolean {
    assertValidHash(hash)
    if (destination.has(hash)) return false
    const sourcePath = this.pathFor(hash)
    if (!existsSync(sourcePath)) return false
    const targetPath = destination.pathFor(hash)
    const shardDir = dirname(targetPath)
    mkdirSync(shardDir, { recursive: true, mode: 0o700 })
    const temp = `${targetPath}.${process.pid}.${++tempCounter}.tmp`
    try {
      copyFileSync(sourcePath, temp)
      renameSync(temp, targetPath)
      destination.remember(hash)
      return true
    } catch (error) {
      try {
        unlinkSync(temp)
      } catch {
        // Ignore cleanup errors.
      }
      if (existsSync(targetPath)) {
        destination.remember(hash)
        return false
      }
      throw error
    }
  }

  delete(hash: string): number {
    assertValidHash(hash)
    this.knownPresent.delete(hash)
    const target = this.pathFor(hash)
    try {
      const info = statSync(target)
      unlinkSync(target)
      return info.size
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return 0
      throw error
    }
  }

  listFiles(): BlobFileInfo[] {
    const out: BlobFileInfo[] = []
    if (!existsSync(this.rootDir)) return out
    for (const l1 of readdirSync(this.rootDir, { withFileTypes: true })) {
      if (!l1.isDirectory()) continue
      const l1Path = join(this.rootDir, l1.name)
      for (const l2 of readdirSync(l1Path, { withFileTypes: true })) {
        if (!l2.isDirectory()) continue
        const l2Path = join(l1Path, l2.name)
        for (const entry of readdirSync(l2Path, { withFileTypes: true })) {
          if (!entry.isFile() || !entry.name.endsWith('.dz')) continue
          const hash = entry.name.slice(0, -3)
          if (!HASH_RE.test(hash)) continue
          const filePath = join(l2Path, entry.name)
          try {
            const info = statSync(filePath)
            out.push({ hash, path: filePath, size: info.size, mtimeMs: info.mtimeMs })
          } catch {
            // Skip files removed concurrently.
          }
        }
      }
    }
    return out
  }

  stats(): BlobStoreStats {
    let files = 0
    let bytes = 0
    for (const entry of this.listFiles()) {
      files++
      bytes += entry.size
    }
    return { files, bytes }
  }

  clearCache() {
    this.knownPresent.clear()
    this.ensuredDirs.clear()
  }

  private remember(hash: string) {
    if (this.knownPresent.size >= MAX_KNOWN_HASHES) this.knownPresent.clear()
    this.knownPresent.add(hash)
  }
}

const storeCache = new Map<string, FileBlobStore>()

export function openBlobStoreAt(blobsDir: string): FileBlobStore {
  const normalized = resolve(blobsDir)
  let store = storeCache.get(normalized)
  if (!store) {
    store = new FileBlobStore(normalized)
    storeCache.set(normalized, store)
  }
  return store
}

/** Returns a `FileBlobStore` rooted at `<dataDir>/blobs` for file-backed SQLite databases,
 * or `undefined` for `:memory:` databases so in-memory tests stay self-contained. */
export function openBlobStoreForDatabase(db: Database.Database): FileBlobStore | undefined {
  if (db.memory || db.name === ':memory:') return undefined
  return openBlobStoreAt(blobsDirectoryForDatabase(db.name))
}

/** Resolves the companion `blobs/` directory for a database or backup snapshot path.
 * Checks `<dir>/blobs` first, then `<dir>/../blobs` when `sourcePath` lives under `backups/`. */
export function resolveCompanionBlobStore(sourcePath: string): FileBlobStore | undefined {
  const dir = dirname(resolve(sourcePath))
  const direct = join(dir, 'blobs')
  if (existsSync(direct)) return openBlobStoreAt(direct)
  if (basename(dir) === 'backups') {
    const parentBlobs = join(dirname(dir), 'blobs')
    if (existsSync(parentBlobs)) return openBlobStoreAt(parentBlobs)
  }
  return undefined
}

function hasTable(db: Database.Database, name: string): boolean {
  return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name)
}

/** Collects every content-addressed blob hash referenced by `checkpoint_blobs`, `attachment_blobs`,
 * and `artifact_blob_refs` in `db`. */
export function collectReferencedBlobHashes(
  db: Database.Database,
  target = new Set<string>(),
): Set<string> {
  if (hasTable(db, 'checkpoint_blobs')) {
    for (const row of db
      .prepare('SELECT hash, base_hash FROM checkpoint_blobs')
      .iterate() as Iterable<{ hash: string; base_hash: string | null }>) {
      if (row.hash) {
        target.add(checkpointBlobStorageKey(row.hash, row.base_hash))
      }
      if (row.base_hash) target.add(row.base_hash)
    }
  }
  if (hasTable(db, 'attachment_blobs')) {
    for (const row of db.prepare('SELECT hash FROM attachment_blobs').iterate() as Iterable<{
      hash: string
    }>) {
      if (row.hash) target.add(row.hash)
    }
  }
  if (hasTable(db, 'artifact_blob_refs')) {
    for (const row of db.prepare('SELECT blob_hash FROM artifact_blob_refs').iterate() as Iterable<{
      blob_hash: string
    }>) {
      if (row.blob_hash) target.add(row.blob_hash)
    }
  }
  return target
}

export interface BlobPruneResult {
  removedFiles: number
  reclaimedBytes: number
  scannedBackups: number
  skippedReason?: string
}

/** Backup-aware mark-and-sweep garbage collection for `<dataDir>/blobs/`.
 * Scans `coreDb` AND every retained SQLite backup under `<dataDir>/backups/` so blobs referenced
 * by any restorable backup are never removed. Skips newly written blobs within `graceMs`. */
export function pruneUnreferencedBlobFiles(
  coreDb: Database.Database,
  blobStore: FileBlobStore | undefined = openBlobStoreForDatabase(coreDb),
  options: { graceMs?: number; includeBackups?: boolean; now?: number } = {},
): BlobPruneResult {
  if (!blobStore || coreDb.readonly) {
    return { removedFiles: 0, reclaimedBytes: 0, scannedBackups: 0 }
  }
  const live = collectReferencedBlobHashes(coreDb)
  let scannedBackups = 0

  if (options.includeBackups !== false && !coreDb.memory && coreDb.name !== ':memory:') {
    const backupsDir = join(dirname(resolve(coreDb.name)), 'backups')
    if (existsSync(backupsDir)) {
      let entries: string[]
      try {
        entries = readdirSync(backupsDir).filter((name) => BACKUP_FILE_RE.test(name))
      } catch {
        return {
          removedFiles: 0,
          reclaimedBytes: 0,
          scannedBackups: 0,
          skippedReason: 'unreadable-backups-dir',
        }
      }
      for (const name of entries) {
        const backupPath = join(backupsDir, name)
        let backupDb: Database.Database | undefined
        try {
          backupDb = new Database(backupPath, { readonly: true, fileMustExist: true })
          collectReferencedBlobHashes(backupDb, live)
          scannedBackups++
        } catch {
          // Never delete blobs if any retained backup could not be inspected.
          return {
            removedFiles: 0,
            reclaimedBytes: 0,
            scannedBackups,
            skippedReason: `unreadable-backup:${name}`,
          }
        } finally {
          backupDb?.close()
        }
      }
    }
  }

  const now = options.now ?? Date.now()
  const graceMs = options.graceMs ?? DEFAULT_GC_GRACE_MS
  const cutoffMs = now - graceMs
  let removedFiles = 0
  let reclaimedBytes = 0

  for (const file of blobStore.listFiles()) {
    if (live.has(file.hash)) continue
    if (graceMs > 0 && file.mtimeMs > cutoffMs) continue
    reclaimedBytes += blobStore.delete(file.hash)
    removedFiles++
  }

  return { removedFiles, reclaimedBytes, scannedBackups }
}
