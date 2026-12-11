import { describe, expect, it } from 'vite-plus/test'
import Database from 'better-sqlite3'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from './database.js'
import { createServices } from '../services.js'

/** Released-schema upgrade migration matrix test:
 * Snapshots historical SQLite schemas from older Dovo releases and proves that opening them
 * with the current `openDatabase` + `createServices` migrates forward cleanly with zero data loss. */
describe('released-schema upgrade migration matrix', () => {
  const tempDirs: string[] = []
  function makeDbPath(name: string) {
    const dir = mkdtempSync(join(tmpdir(), `dovo-mig-${name}-`))
    tempDirs.push(dir)
    return join(dir, 'runtime.sqlite')
  }

  it('upgrades a v1 legacy database missing question_responses columns and newer feature tables', () => {
    const dbPath = makeDbPath('v1')
    const legacy = new Database(dbPath)
    legacy.exec(`
      CREATE TABLE documents (id TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE devices (id TEXT PRIMARY KEY, name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, revoked_at TEXT);
      CREATE TABLE job_runs (id TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE task_submissions (task_id TEXT NOT NULL, message_id TEXT NOT NULL, fingerprint TEXT NOT NULL, PRIMARY KEY (task_id, message_id));
      CREATE TABLE queue_restore_receipts (task_id TEXT NOT NULL, id TEXT NOT NULL, fingerprint TEXT NOT NULL, PRIMARY KEY (task_id, id));
      CREATE TABLE question_responses (id TEXT PRIMARY KEY, task_id TEXT NOT NULL, fingerprint TEXT NOT NULL);
      CREATE TABLE deliveries (key TEXT PRIMARY KEY, created_at TEXT NOT NULL);
    `)
    legacy
      .prepare('INSERT INTO devices (id, name, token_hash, created_at) VALUES (?, ?, ?, ?)')
      .run('dev-legacy-1', 'Old Laptop', 'hash-legacy-1', '2025-06-01T00:00:00.000Z')
    legacy
      .prepare('INSERT INTO question_responses (id, task_id, fingerprint) VALUES (?, ?, ?)')
      .run('q-1', 't-1', 'fp-1')
    legacy.close()

    const migrated = openDatabase(dbPath)
    const services = createServices(migrated, 'owner-token-test-1234567890')
    try {
      const cols = migrated.prepare('PRAGMA table_info(question_responses)').all() as Array<{
        name: string
      }>
      expect(cols.map((c) => c.name)).toContain('attachments')
      expect(cols.map((c) => c.name)).toContain('prompt')

      const device = migrated
        .prepare('SELECT id, name FROM devices WHERE id = ?')
        .get('dev-legacy-1') as { id: string; name: string } | undefined
      expect(device).toEqual({ id: 'dev-legacy-1', name: 'Old Laptop' })

      const receipt = migrated
        .prepare('SELECT id, attachments, prompt FROM question_responses WHERE id = ?')
        .get('q-1') as { id: string; attachments: string | null; prompt: string | null }
      expect(receipt).toEqual({ id: 'q-1', attachments: null, prompt: null })

      expect(services.store.get().tasks).toBeDefined()
    } finally {
      services.acpController.abort()
      migrated.close()
      for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
    }
  })

  it('upgrades a v2 database with existing workspace document and preserves tasks and repositories', () => {
    const dbPath = makeDbPath('v2')
    const legacy = new Database(dbPath)
    legacy.exec(`
      CREATE TABLE documents (id TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE devices (id TEXT PRIMARY KEY, name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, revoked_at TEXT);
      CREATE TABLE job_runs (id TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE task_submissions (task_id TEXT NOT NULL, message_id TEXT NOT NULL, fingerprint TEXT NOT NULL, PRIMARY KEY (task_id, message_id));
      CREATE TABLE queue_restore_receipts (task_id TEXT NOT NULL, id TEXT NOT NULL, fingerprint TEXT NOT NULL, PRIMARY KEY (task_id, id));
      CREATE TABLE question_responses (id TEXT PRIMARY KEY, task_id TEXT NOT NULL, fingerprint TEXT NOT NULL, attachments TEXT);
      CREATE TABLE deliveries (key TEXT PRIMARY KEY, created_at TEXT NOT NULL);
    `)
    legacy.prepare('INSERT INTO documents (id, value) VALUES (?, ?)').run(
      'workspace',
      JSON.stringify({
        version: 1,
        runtimeAddress: 'http://127.0.0.1:4321',
        repositories: [
          { id: 'repo-1', name: 'legacy-app', path: '/tmp/legacy-app', branch: 'main' },
        ],
        agents: [],
        tasks: [
          {
            id: 'task-legacy-1',
            title: 'Carry forward thread',
            repositoryId: 'repo-1',
            agentId: 'codex',
            status: 'done',
            createdAt: '2026-01-01T00:00:00.000Z',
            messages: [
              {
                id: 'm-1',
                role: 'user',
                text: 'Preserve me across upgrade',
                createdAt: '2026-01-01T00:00:00.000Z',
              },
            ],
            files: [],
            draft: 'unsent draft survives',
            example: false,
          },
        ],
        automations: [],
      }),
    )
    legacy.close()

    const migrated = openDatabase(dbPath)
    const services = createServices(migrated, 'owner-token-test-1234567890')
    try {
      const ws = services.store.get()
      expect(ws.repositories.some((r) => r.id === 'repo-1')).toBe(true)
      const task = services.store.task('task-legacy-1')
      expect(task?.draft).toBe('unsent draft survives')
      expect(task?.messages[0]?.text).toBe('Preserve me across upgrade')
    } finally {
      services.acpController.abort()
      migrated.close()
      for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
    }
  })
})
