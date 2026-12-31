import Database from 'better-sqlite3'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import {
  FileBlobStore,
  collectReferencedBlobHashes,
  openBlobStoreAt,
  openBlobStoreForDatabase,
  pruneUnreferencedBlobFiles,
  resolveCompanionBlobStore,
} from './blob-store.js'
import { openDatabase } from './database.js'

const hashOf = (text: string) => createHash('sha256').update(text).digest('base64url')

describe('FileBlobStore', () => {
  it('returns undefined for :memory: databases', () => {
    const db = openDatabase(':memory:')
    try {
      expect(openBlobStoreForDatabase(db)).toBeUndefined()
    } finally {
      db.close()
    }
  })

  it('stores, deduplicates, reads, copies, and rejects invalid hashes', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dovo-blobs-'))
    try {
      const store = new FileBlobStore(join(dir, 'blobs'))
      const hash = hashOf('hello world')
      const bytes = Buffer.from([1, 2, 3, 4, 5])
      expect(store.has(hash)).toBe(false)
      expect(store.get(hash)).toBeUndefined()
      expect(store.put(hash, bytes)).toBe(true)
      expect(store.put(hash, bytes)).toBe(false)
      expect(store.has(hash)).toBe(true)
      expect(store.get(hash)).toEqual(bytes)
      expect(existsSync(store.pathFor(hash))).toBe(true)
      expect(store.stats()).toEqual({ files: 1, bytes: 5 })

      const dest = openBlobStoreAt(join(dir, 'export-blobs'))
      expect(store.copyTo(hash, dest)).toBe(true)
      expect(store.copyTo(hash, dest)).toBe(false)
      expect(dest.get(hash)).toEqual(bytes)

      expect(() => store.get('../escape')).toThrow(/Invalid content-addressed blob hash/)
      expect(() => store.put('short', bytes)).toThrow(/Invalid content-addressed blob hash/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('preserves blobs referenced by retained backups and honors the mtime grace window', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dovo-blobs-gc-'))
    try {
      const dbPath = join(dir, 'runtime.sqlite')
      const db = openDatabase(dbPath)
      const store = openBlobStoreForDatabase(db)!
      db.exec(`
        CREATE TABLE checkpoint_blobs (hash TEXT PRIMARY KEY, base_hash TEXT, path_hint TEXT, data BLOB NOT NULL);
        CREATE TABLE attachment_blobs (hash TEXT PRIMARY KEY, data BLOB NOT NULL);
        CREATE TABLE artifact_blob_refs (artifact_id TEXT NOT NULL, revision INTEGER NOT NULL, blob_hash TEXT NOT NULL, PRIMARY KEY(artifact_id, revision));
      `)
      const liveHash = hashOf('live')
      const backupOnlyHash = hashOf('backup-only')
      const orphanHash = hashOf('orphan')
      const recentOrphanHash = hashOf('recent-orphan')
      for (const h of [liveHash, backupOnlyHash, orphanHash, recentOrphanHash]) {
        store.put(h, Buffer.from(`payload:${h}`))
      }
      db.prepare('INSERT INTO checkpoint_blobs VALUES (?, NULL, NULL, ?)').run(
        liveHash,
        Buffer.alloc(0),
      )

      const backupsDir = join(dir, 'backups')
      mkdirSync(backupsDir, { recursive: true })
      const backupPath = join(backupsDir, 'runtime-backup-123.sqlite')
      const backupDb = new Database(backupPath)
      backupDb.exec('CREATE TABLE attachment_blobs (hash TEXT PRIMARY KEY, data BLOB NOT NULL);')
      backupDb
        .prepare('INSERT INTO attachment_blobs VALUES (?, ?)')
        .run(backupOnlyHash, Buffer.alloc(0))
      backupDb.close()

      expect(resolveCompanionBlobStore(backupPath)?.rootDir).toBe(store.rootDir)
      expect(collectReferencedBlobHashes(db).has(liveHash)).toBe(true)

      // With a 10-minute grace window and current time, recently written orphans are spared.
      const spared = pruneUnreferencedBlobFiles(db, store, { graceMs: 600_000 })
      expect(spared.removedFiles).toBe(0)
      expect(spared.scannedBackups).toBe(1)

      // With graceMs = 0, unreferenced orphans are deleted while live + backup-only blobs survive.
      const pruned = pruneUnreferencedBlobFiles(db, store, { graceMs: 0 })
      expect(pruned.removedFiles).toBe(2)
      expect(pruned.scannedBackups).toBe(1)
      expect(store.has(liveHash)).toBe(true)
      expect(store.has(backupOnlyHash)).toBe(true)
      expect(store.has(orphanHash)).toBe(false)
      expect(store.has(recentOrphanHash)).toBe(false)
      db.close()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('externalizes checkpoints (base + delta), attachments, and large artifacts without key collisions and rehearses restore', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dovo-blobs-e2e-'))
    try {
      const dbPath = join(dir, 'runtime.sqlite')
      const db = openDatabase(dbPath)
      const { WorkspaceStore } = await import('./workspace.js')
      const { Activity } = await import('./activity.js')
      const { CheckpointBlobs, verifyCheckpointBlobs } = await import('./checkpoint-blobs.js')
      const { Attachments } = await import('./attachments.js')
      const { Artifacts } = await import('../artifacts/artifacts.js')
      const { rehearseRuntimeRestore } = await import('./recovery.js')
      const { RuntimeBackups } = await import('./backups.js')

      const store = new WorkspaceStore(db)
      const activity = new Activity(db)
      const attachments = new Attachments(db, store, activity)
      const artifacts = new Artifacts(db, store, activity, () => ({
        enableArtifacts: true,
        settledArtifactRetention: 'forever',
        archivedArtifactRetention: 'forever',
      }))

      const now = '2026-04-01T12:00:00.000Z'
      const taskId = 'task-cas'
      const baseText = 'export const line = "base-version-content";\n'.repeat(200)
      const deltaText = `${baseText}export const added = 42;\n`
      store.update((ws) => ({
        ...ws,
        tasks: [
          {
            id: taskId,
            title: 'CAS Test',
            repositoryId: '',
            agentId: 'default',
            execution: 'main',
            status: 'done',
            draft: '',
            example: false,
            messages: [
              { id: 'm1', role: 'user', text: 'hello' },
              { id: 'm2', role: 'assistant', text: 'done' },
            ],
            turns: [
              {
                id: 't1',
                userId: 'm1',
                assistantId: 'm2',
                agentId: 'default',
                provider: 'codex',
                model: 'gpt-5',
                startedAt: now,
                finishedAt: now,
                status: 'completed',
                checkpoint: {
                  before: 'aaa',
                  after: 'bbb',
                  omitted: [],
                  files: [
                    { path: 'src/app.ts', before: baseText, after: deltaText, viewed: false },
                  ],
                },
              },
            ],
            files: [],
            createdAt: now,
            updatedAt: now,
          },
        ],
      }))

      // Checkpoint blobs should be stored externally in blobs/ with 0 inline bytes in SQLite.
      const blobRows = db
        .prepare('SELECT hash, base_hash, octet_length(data) AS len FROM checkpoint_blobs')
        .all() as Array<{ hash: string; base_hash: string | null; len: number }>
      expect(blobRows.length).toBe(2)
      expect(blobRows.every((r) => r.len === 0)).toBe(true)
      expect(verifyCheckpointBlobs(db)).toEqual([])

      // Upload an attachment with the EXACT same bytes as the dictionary-compressed deltaText!
      // Standalone attachment key must never collide with delta checkpoint key.
      const uploaded = attachments.receiveHandoff(
        taskId,
        {
          id: 'att-1',
          name: 'app.ts',
          mime: 'text/plain',
          size: Buffer.byteLength(deltaText, 'utf8'),
        },
        Buffer.from(deltaText, 'utf8'),
      )
      const readAtt = attachments.read(taskId, uploaded.id)
      expect(Buffer.from(readAtt.data, 'base64').toString('utf8')).toBe(deltaText)
      expect(db.prepare('SELECT SUM(octet_length(data)) FROM attachment_blobs').pluck().get()).toBe(
        0,
      )

      // Write a large (>= 4 KiB) artifact and verify externalization + round-trip.
      const bigBody = '# Report\n' + 'Data row 1234567890\n'.repeat(400)
      const meta = await artifacts.write({
        taskId,
        title: 'Big Report',
        format: 'markdown',
        content: bigBody,
      })
      expect(db.prepare('SELECT value FROM artifacts WHERE id = ?').pluck().get(meta.id)).toBe('')
      expect(artifacts.read(taskId, meta.id).content).toBe(bigBody)

      // Re-read checkpoint turn from fresh CheckpointBlobs instance (cold cache) and verify backup rehearsal.
      const hydrated = new CheckpointBlobs(db).hydrateTurn(taskId, store.task(taskId).turns![0]!)
      expect(hydrated.checkpoint?.files[0]?.before).toBe(baseText)
      expect(hydrated.checkpoint?.files[0]?.after).toBe(deltaText)

      const backups = new RuntimeBackups(dbPath)
      const backup = await backups.create()
      const rehearsal = await rehearseRuntimeRestore(backup.path)
      expect(rehearsal.historyValid).toBe(true)
      expect(rehearsal.conversationIssues).toEqual([])

      // Deleting the artifact removes its blob ref cleanly.
      artifacts.delete(taskId, meta.id, meta.revision)
      expect(
        db
          .prepare('SELECT COUNT(*) FROM artifact_blob_refs WHERE artifact_id = ?')
          .pluck()
          .get(meta.id),
      ).toBe(0)
      db.close()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
