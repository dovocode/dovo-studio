import Database from 'better-sqlite3'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { decode, turnSchema } from '@dovo/protocol'
import { openDatabase } from './database.js'
import { createServices } from '../services.js'
import { compactRuntimeDatabase } from './database-compaction.js'
import { storageMaintenance } from './storage-cleanup.js'
import { verifyCheckpointBlobs } from './checkpoint-blobs.js'
import { openBlobStoreForDatabase } from './blob-store.js'
import { telemetryDatabasePath } from './telemetry-db.js'
import { ThreadReplicationJournal } from './thread-replication-journal.js'
import { RuntimeBackups } from './backups.js'
import { rehearseRuntimeRestore } from './recovery.js'

const tempDirs: string[] = []

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function totalDbBytes(path: string) {
  const main = statSync(path).size
  const wal = statSync(`${path}-wal`, { throwIfNoEntry: false })?.size ?? 0
  return main + wal
}

describe('database compaction and storage maintenance', () => {
  it('cuts a legacy auto_vacuum=0 database by >80% losslessly while preserving every read path', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dovo-compact-'))
    tempDirs.push(dir)
    const dbPath = join(dir, 'runtime.sqlite')

    // Build a legacy database with auto_vacuum = 0 (NONE), dead freelist pages, and uncompressed tables.
    // Seed enough dead freelist + uncompressed payload to dwarf the ~2.1 MB empty runtime schema.
    const legacy = new Database(dbPath)
    legacy.pragma('auto_vacuum = NONE')
    legacy.pragma('journal_mode = WAL')
    legacy.exec('CREATE TABLE bloat (id INTEGER PRIMARY KEY, body TEXT)')
    const pad = 'bloat-padding-segment-'.repeat(400)
    const insBloat = legacy.prepare('INSERT INTO bloat (body) VALUES (?)')
    legacy.transaction(() => {
      for (let i = 0; i < 1600; i++) insBloat.run(`${i}:${pad}`)
    })()
    legacy.exec('DROP TABLE bloat')
    legacy.pragma('wal_checkpoint(TRUNCATE)')
    legacy.close()

    // Prepare realistic fixture contents before seeding so both cold-reopen and post-compaction checks reuse them.
    const baseCode = Array.from(
      { length: 400 },
      (_, i) => `export function step_${i}(input: string) { return input + "_${i}" }`,
    ).join('\n')
    const v1 = baseCode.replace('"_50"', '"_edited_50"')
    const v2 = v1.replace('"_250"', '"_edited_250"')
    const taskFilesPayload = [{ path: 'src/parser.ts', before: baseCode, after: v2, viewed: false }]
    const sharedAttachment = Buffer.from(
      '{"log":"' + 'duplicate json attachment '.repeat(400) + '"}',
    )
    const turn1 = decode(turnSchema, {
      id: 't1',
      assistantId: 'm2',
      agentId: 'codex',
      provider: 'codex',
      model: 'gpt-5',
      startedAt: '2026-01-01T00:00:00.000Z',
      finishedAt: '2026-01-01T00:00:01.000Z',
      status: 'completed',
      checkpoint: {
        before: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        after: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        files: [{ path: 'src/parser.ts', before: baseCode, after: v1, viewed: false }],
        omitted: [],
      },
    })
    const turn2 = decode(turnSchema, {
      id: 't2',
      assistantId: 'm3',
      agentId: 'codex',
      provider: 'codex',
      model: 'gpt-5',
      startedAt: '2026-01-01T00:00:01.000Z',
      finishedAt: '2026-01-01T00:00:02.000Z',
      status: 'completed',
      checkpoint: {
        before: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        after: 'cccccccccccccccccccccccccccccccccccccccc',
        files: [{ path: 'src/parser.ts', before: v1, after: v2, viewed: false }],
        omitted: [],
      },
    })

    const db = openDatabase(dbPath)
    const services = createServices(db, 'owner-token-compact-test-12345')
    try {
      expect(db.pragma('auto_vacuum', { simple: true })).toBe(0)

      // Seed a repository + task via workspace store so all tables exist.
      services.store.update((ws) => ({
        ...ws,
        repositories: [{ id: 'repo-1', name: 'demo', path: dir, branch: 'main' }],
        tasks: [
          {
            id: 'task-1',
            title: 'Compaction test',
            repositoryId: 'repo-1',
            agentId: 'codex',
            status: 'done',
            createdAt: '2026-01-01T00:00:00.000Z',
            archived: true,
            archivedAt: '2026-01-02T00:00:00.000Z',
            messages: [
              {
                id: 'm1',
                role: 'user',
                text: 'Update the parser',
                createdAt: '2026-01-01T00:00:00.000Z',
              },
              {
                id: 'm2',
                role: 'assistant',
                text: 'Updated',
                turnId: 't1',
                createdAt: '2026-01-01T00:00:01.000Z',
              },
              {
                id: 'm3',
                role: 'assistant',
                text: 'Updated again',
                turnId: 't2',
                createdAt: '2026-01-01T00:00:02.000Z',
              },
            ],
            turns: [],
            files: taskFilesPayload,
            draft: '',
            example: false,
          },
        ],
      }))

      // Insert legacy uncompressed inline turns, task files, artifacts, activity, and duplicate attachments.
      db.prepare('INSERT INTO conversation_items VALUES (?, ?, ?, ?, ?)').run(
        'task-1',
        'turn',
        't1',
        0,
        JSON.stringify(turn1),
      )
      db.prepare('INSERT INTO conversation_items VALUES (?, ?, ?, ?, ?)').run(
        'task-1',
        'turn',
        't2',
        1,
        JSON.stringify(turn2),
      )
      db.prepare("UPDATE workspace_tasks SET turns = 2 WHERE task_id = 'task-1'").run()

      // Overwrite workspace_task_files with legacy uncompressed JSON text (pre-upgrade format)
      db.prepare('INSERT OR REPLACE INTO workspace_task_files VALUES (?, ?)').run(
        'task-1',
        JSON.stringify(taskFilesPayload),
      )

      // Legacy uncompressed artifacts (two revisions)
      const artifactDoc = (revision: number, updatedAt: string) => ({
        id: '11111111-1111-4111-8111-111111111111',
        taskId: 'task-1',
        title: 'Report',
        format: 'markdown',
        content: `# Report rev ${revision}\n` + 'Detailed benchmark row line.\n'.repeat(400),
        revision,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt,
      })
      for (const [rev, ts] of [
        [1, '2026-01-01T00:00:00.000Z'],
        [2, '2026-06-01T00:00:00.000Z'],
      ] as const) {
        const doc = artifactDoc(rev, ts)
        const { content: _, ...meta } = doc
        db.prepare('INSERT INTO artifacts VALUES (?, ?, ?, ?, ?)').run(
          doc.id,
          doc.taskId,
          doc.revision,
          JSON.stringify(meta),
          JSON.stringify(doc),
        )
      }

      // Legacy uncompressed activity tool rows with searchable needle
      const toolPayload = JSON.stringify({
        turnId: 't1',
        toolId: 'call-1',
        output: 'UNIQUE_COMPRESSED_SEARCH_NEEDLE\n' + 'repeated log output line\n'.repeat(1600),
      })
      const insertActivity = services.telemetryDb.prepare(
        'INSERT INTO activity VALUES (?, ?, ?, ?, ?, ?)',
      )
      services.telemetryDb.transaction(() => {
        for (let i = 0; i < 80; i++) {
          insertActivity.run(
            `act-legacy-${i}`,
            '2026-01-01T00:00:00.000Z',
            'tool',
            'task-1',
            `Run tool ${i}`,
            toolPayload,
          )
        }
      })()

      // Legacy uncompressed replication records (3x duplicate JSON across versions/registers/state_log)
      const repVersion = {
        key: JSON.stringify(['local-owner', 'task-1', 'message', 'm-rep']),
        updatedAt: 1700000000000,
        changeId: 'local-owner:1700000000000',
        deleted: false as const,
        value: {
          ownerRuntimeId: 'local-owner',
          threadId: 'task-1',
          kind: 'message' as const,
          messageId: 'm-rep',
          position: 0,
          message: {
            id: 'm-rep',
            role: 'assistant' as const,
            text: 'Replicated assistant transcript payload. '.repeat(200),
          },
        },
      }
      const repIdentity = JSON.stringify([
        repVersion.key,
        repVersion.updatedAt,
        repVersion.changeId,
      ])
      const repJson = JSON.stringify(repVersion)
      db.prepare(
        'INSERT OR REPLACE INTO thread_versions (identity, value, updated_at, kind) VALUES (?, ?, ?, ?)',
      ).run(repIdentity, repJson, repVersion.updatedAt, 'message')
      db.prepare(
        'INSERT OR REPLACE INTO thread_registers (key, value, owner_runtime_id, thread_id, kind, position, message_id, has_message) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      ).run(repVersion.key, repJson, 'local-owner', 'task-1', 'message', 0, 'm-rep', 1)
      db.prepare('INSERT OR REPLACE INTO thread_state_log VALUES (?, ?)').run(1, repJson)

      // Legacy duplicate uncompressed attachments (raw inline BLOBs, no attachment_blob_refs row)
      const attMeta = (id: string) =>
        JSON.stringify({
          id,
          name: `${id}.json`,
          mime: 'application/json',
          size: sharedAttachment.length,
        })
      db.prepare('INSERT INTO attachments VALUES (?, ?, ?, ?)').run(
        '22222222-2222-4222-8222-222222222221',
        'task-1',
        attMeta('22222222-2222-4222-8222-222222222221'),
        sharedAttachment,
      )
      db.prepare('INSERT INTO attachments VALUES (?, ?, ?, ?)').run(
        '22222222-2222-4222-8222-222222222222',
        'task-1',
        attMeta('22222222-2222-4222-8222-222222222222'),
        sharedAttachment,
      )
      db.pragma('wal_checkpoint(TRUNCATE)')

      // Reopen cold to simulate upgrading an existing legacy runtime database.
      services.acpController.abort()
      db.close()
    } finally {
      if (db.open) {
        services.acpController.abort()
        db.close()
      }
    }

    const upgradedDb = openDatabase(dbPath)
    const upgraded = createServices(upgradedDb, 'owner-token-compact-test-12345')
    try {
      const bytesBefore = totalDbBytes(dbPath)
      const breakdownBefore = storageMaintenance(upgradedDb, 'breakdown', {})
      expect(breakdownBefore.autoVacuum).toBe(0)
      expect(breakdownBefore.uncompactedTurns).toBe(2)
      expect(breakdownBefore.uncompactedActivityRows).toBe(80)
      expect(breakdownBefore.uncompactedArtifactRows).toBe(2)
      expect(breakdownBefore.uncompactedTaskFileRows).toBe(1)
      expect(breakdownBefore.uncompactedAttachmentRows).toBe(2)

      // Run full lossless compaction + auto_vacuum upgrade via storageMaintenance.
      const res = storageMaintenance(upgradedDb, 'cleanup', {
        dryRun: false,
        compact: true,
        vacuum: true,
      })
      const bytesAfter = totalDbBytes(dbPath)

      expect(res.ok).toBe(true)
      expect(res.compaction?.migratedTurns).toBe(2)
      expect(res.compaction?.compressedTaskFiles).toBe(1)
      expect(res.compaction?.externalizedArtifacts).toBe(2)
      expect(res.compaction?.compressedActivity).toBe(80)
      expect(res.compaction?.deduplicatedAttachments).toBe(2)
      expect(res.compaction?.compressedReplicationVersions).toBeGreaterThanOrEqual(1)
      expect(res.compaction?.compressedReplicationRegisters).toBeGreaterThanOrEqual(1)
      expect(res.compaction?.deduplicatedReplicationStateLog).toBe(1)
      expect(res.compaction?.autoVacuumBefore).toBe(0)
      expect(res.compaction?.autoVacuumAfter).toBe(2)
      expect(res.compaction?.vacuumed).toBe(true)
      expect(statSync(`${dbPath}-wal`, { throwIfNoEntry: false })?.size ?? 0).toBe(0)
      expect(bytesAfter).toBeLessThan(bytesBefore * 0.2)

      // Verify 3-tier layout: companion telemetry.sqlite + sharded blobs/ store + compact core DB.
      expect(statSync(telemetryDatabasePath(dbPath)).size).toBeGreaterThan(0)
      const blobStore = openBlobStoreForDatabase(upgradedDb)!
      expect(blobStore.stats().files).toBeGreaterThanOrEqual(5)
      expect(
        upgradedDb.prepare('SELECT SUM(octet_length(data)) FROM checkpoint_blobs').pluck().get(),
      ).toBe(0)
      expect(
        upgradedDb.prepare('SELECT SUM(octet_length(data)) FROM attachment_blobs').pluck().get(),
      ).toBe(0)
      expect(
        upgradedDb.prepare('SELECT value FROM thread_state_log WHERE sequence = 1').pluck().get(),
      ).toMatch(/^@v:/)
      const loadedJournal = new ThreadReplicationJournal(
        upgradedDb,
        upgraded.runtimeId,
        upgraded.telemetryDb,
      )
        .storage(upgraded.store)
        .load() as {
        journal: Array<{ sequence: number; version: { value: { message?: { text: string } } } }>
      }
      expect(loadedJournal.journal).toHaveLength(1)
      expect(loadedJournal.journal[0]?.version.value.message?.text).toContain(
        'Replicated assistant transcript payload.',
      )

      // Verify backup + isolated restore rehearsal succeed with externalized CAS blobs.
      const backup = await new RuntimeBackups(dbPath).create()
      const rehearsal = await rehearseRuntimeRestore(backup.path)
      expect(rehearsal.historyValid).toBe(true)
      expect(rehearsal.conversationIssues).toEqual([])

      // Verify 100% lossless round-trip reads across every subsystem.
      expect(verifyCheckpointBlobs(upgradedDb)).toEqual([])
      const invalidJson = upgradedDb
        .prepare('SELECT COUNT(*) FROM conversation_items WHERE NOT json_valid(value)')
        .pluck()
        .get()
      expect(invalidJson).toBe(0)

      expect(upgraded.store.taskTurn('task-1', 't1')).toEqual(turn1)
      expect(upgraded.store.taskTurn('task-1', 't2')).toEqual(turn2)
      expect(upgraded.store.taskWithFiles('task-1').files).toEqual(taskFilesPayload)
      expect(upgraded.store.task('task-1').turns).toEqual([turn1, turn2])
      expect(
        upgraded.artifacts.read('task-1', '11111111-1111-4111-8111-111111111111', 1).content,
      ).toContain('# Report rev 1')
      expect(
        upgraded.artifacts.read('task-1', '11111111-1111-4111-8111-111111111111', 2).content,
      ).toContain('# Report rev 2')
      expect(upgraded.attachments.read('task-1', '22222222-2222-4222-8222-222222222221').data).toBe(
        sharedAttachment.toString('base64'),
      )
      expect(upgraded.attachments.read('task-1', '22222222-2222-4222-8222-222222222222').data).toBe(
        sharedAttachment.toString('base64'),
      )
      const blobRows = upgradedDb.prepare('SELECT COUNT(*) FROM attachment_blobs').pluck().get()
      expect(blobRows).toBe(1)

      // Search inside compressed activity.payload still finds matches.
      const searchHits = upgraded.activity.list(
        'UNIQUE_COMPRESSED_SEARCH_NEEDLE',
        'tool',
        0,
        'task-1',
      )
      expect(searchHits.events.length).toBe(80)

      // Rerunning compaction is a clean no-op.
      const second = compactRuntimeDatabase(upgradedDb, { vacuum: true })
      expect(second.migratedTurns).toBe(0)
      expect(second.compressedActivity).toBe(0)
      expect(second.compressedArtifacts).toBe(0)
      expect(second.externalizedArtifacts).toBe(0)
      expect(second.compressedTaskFiles).toBe(0)
      expect(second.deduplicatedAttachments).toBe(0)
      expect(second.compressedReplicationVersions).toBe(0)
      expect(second.deduplicatedReplicationStateLog).toBe(0)
      expect(second.vacuumed).toBe(false)

      // Opt-in Stage 4 retention: dry-run previews, apply deletes old artifact rev + archived checkpoint text.
      const now = Date.parse('2026-06-15T00:00:00.000Z')
      const preview = storageMaintenance(
        upgradedDb,
        'cleanup',
        {
          dryRun: true,
          pruneSupersededArtifactRevisionsOlderThanDays: 30,
          pruneArchivedCheckpointsOlderThanDays: 30,
        },
        now,
      )
      expect(preview.prunedArtifactRevisions).toBe(1)
      expect(preview.prunedArchivedCheckpointTurns).toBe(2)

      const applied = storageMaintenance(
        upgradedDb,
        'cleanup',
        {
          dryRun: false,
          pruneSupersededArtifactRevisionsOlderThanDays: 30,
          pruneArchivedCheckpointsOlderThanDays: 30,
          vacuum: true,
        },
        now,
      )
      expect(applied.prunedArtifactRevisions).toBe(1)
      expect(applied.prunedArchivedCheckpointTurns).toBe(2)
      // Latest artifact revision stays intact; old revision removed.
      expect(
        upgraded.artifacts.read('task-1', '11111111-1111-4111-8111-111111111111').revision,
      ).toBe(2)
      expect(() =>
        upgraded.artifacts.read('task-1', '11111111-1111-4111-8111-111111111111', 1),
      ).toThrow(/not found|artifact/i)
      // Unreferenced checkpoint blobs are reclaimed.
      expect(upgradedDb.prepare('SELECT COUNT(*) FROM checkpoint_blobs').pluck().get()).toBe(0)
    } finally {
      upgraded.acpController.abort()
      upgradedDb.close()
    }
  })
})
