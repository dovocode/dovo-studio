import Database from 'better-sqlite3'
import { describe, expect, it } from 'vite-plus/test'
import { decode, turnSchema, type TaskTurn } from '@dovo/protocol'
import { CheckpointBlobs, verifyCheckpointBlobs } from './checkpoint-blobs.js'

function makeTurn(
  id: string,
  files: Array<{ path: string; before: string; after: string }>,
): TaskTurn {
  return decode(turnSchema, {
    id,
    assistantId: `msg-${id}`,
    agentId: 'codex',
    provider: 'codex',
    model: 'gpt-5',
    startedAt: '2026-01-01T00:00:00.000Z',
    finishedAt: '2026-01-01T00:00:05.000Z',
    status: 'completed',
    checkpoint: {
      before: '1111111111111111111111111111111111111111',
      after: '2222222222222222222222222222222222222222',
      files: files.map((file) => ({
        path: file.path,
        before: file.before,
        after: file.after,
        viewed: false,
      })),
      omitted: [],
    },
  })
}

describe('CheckpointBlobs', () => {
  it('externalizes multi-turn edits with 1-hop zstd dictionary deltas and round-trips losslessly', () => {
    const db = new Database(':memory:')
    db.exec(`CREATE TABLE conversation_items (
      task_id TEXT NOT NULL, kind TEXT NOT NULL, item_id TEXT NOT NULL,
      ordinal INTEGER NOT NULL, value TEXT NOT NULL, PRIMARY KEY(task_id, kind, item_id))`)
    const store = new CheckpointBlobs(db)

    const v0 = Array.from(
      { length: 300 },
      (_, i) => `export const line_${i} = "content_${i}"`,
    ).join('\n')
    const v1 = v0.replace('content_10', 'edited_10')
    const v2 = v1.replace('content_200', 'edited_200')

    const turn1 = makeTurn('t1', [{ path: 'src/app.ts', before: v0, after: v1 }])
    const turn2 = makeTurn('t2', [{ path: 'src/app.ts', before: v1, after: v2 }])

    const stripped1 = store.externalizeTurn('task-1', turn1)
    const stripped2 = store.externalizeTurn('task-1', turn2)

    expect(stripped1.checkpoint?.files[0]?.before).toBe('')
    expect(stripped1.checkpoint?.files[0]?.after).toBe('')
    expect(decode(turnSchema, stripped1)).toBeDefined()

    db.prepare('INSERT INTO conversation_items VALUES (?, ?, ?, ?, ?)').run(
      'task-1',
      'turn',
      't1',
      0,
      JSON.stringify(stripped1),
    )
    db.prepare('INSERT INTO conversation_items VALUES (?, ?, ?, ?, ?)').run(
      'task-1',
      'turn',
      't2',
      1,
      JSON.stringify(stripped2),
    )

    // v1 is deduplicated between turn1.after and turn2.before; only 3 unique blobs exist.
    const blobStats = db
      .prepare('SELECT COUNT(*) AS count, SUM(octet_length(data)) AS bytes FROM checkpoint_blobs')
      .get() as { count: number; bytes: number }
    expect(blobStats.count).toBe(3)
    expect(blobStats.bytes).toBeLessThan((v0.length + v1.length + v2.length) * 0.2)

    // Verify lossless hydration on both single and batch reads.
    const freshReader = new CheckpointBlobs(db)
    expect(freshReader.hydrateTurn('task-1', stripped1)).toEqual(turn1)
    expect(freshReader.hydrateTurns('task-1', [stripped1, stripped2])).toEqual([turn1, turn2])
    expect(verifyCheckpointBlobs(db)).toEqual([])

    // Deleting turn1 must retain the base blob because turn2's delta still depends on it.
    db.prepare("DELETE FROM conversation_items WHERE item_id = 't1'").run()
    store.deleteTurn('task-1', 't1')
    store.pruneUnreferenced()
    expect(freshReader.hydrateTurn('task-1', stripped2)).toEqual(turn2)
    expect(verifyCheckpointBlobs(db)).toEqual([])

    // Deleting turn2 allows GC to reclaim all remaining blobs (deltas + base).
    db.prepare("DELETE FROM conversation_items WHERE item_id = 't2'").run()
    store.deleteTurn('task-1', 't2')
    const pruned = store.pruneUnreferenced()
    expect(pruned.removedBlobs).toBeGreaterThan(0)
    const remaining = db.prepare('SELECT COUNT(*) AS count FROM checkpoint_blobs').get() as {
      count: number
    }
    expect(remaining.count).toBe(0)
    db.close()
  })

  it('migrates legacy inline turns into checkpoint_blobs idempotently', () => {
    const db = new Database(':memory:')
    db.exec(`CREATE TABLE conversation_items (
      task_id TEXT NOT NULL, kind TEXT NOT NULL, item_id TEXT NOT NULL,
      ordinal INTEGER NOT NULL, value TEXT NOT NULL, PRIMARY KEY(task_id, kind, item_id))`)
    const bodyA = 'function alpha() { return 1 }\n'.repeat(120)
    const bodyB = bodyA + 'function beta() { return 2 }\n'
    const turn = makeTurn('legacy-1', [{ path: 'src/legacy.ts', before: bodyA, after: bodyB }])
    db.prepare('INSERT INTO conversation_items VALUES (?, ?, ?, ?, ?)').run(
      'task-legacy',
      'turn',
      'legacy-1',
      0,
      JSON.stringify(turn),
    )

    const store = new CheckpointBlobs(db)
    const first = store.migrateInlineTurns()
    expect(first.migrated).toBe(1)
    expect(first.done).toBe(true)

    // Rerunning does zero duplicate work.
    const second = store.migrateInlineTurns()
    expect(second.migrated).toBe(0)

    const rawRow = db
      .prepare("SELECT value FROM conversation_items WHERE item_id = 'legacy-1'")
      .get() as { value: string }
    expect(rawRow.value.length).toBeLessThan(1000)
    expect(store.hydrateTurn('task-legacy', decode(turnSchema, JSON.parse(rawRow.value)))).toEqual(
      turn,
    )
    expect(verifyCheckpointBlobs(db)).toEqual([])
    db.close()
  })

  it('hydrates turns with >64 blobs even when a cached base dictionary would be LRU-evicted mid-batch', () => {
    const db = new Database(':memory:')
    db.exec(`CREATE TABLE conversation_items (
      task_id TEXT NOT NULL, kind TEXT NOT NULL, item_id TEXT NOT NULL,
      ordinal INTEGER NOT NULL, value TEXT NOT NULL, PRIMARY KEY(task_id, kind, item_id))`)
    const writer = new CheckpointBlobs(db)

    const baseContent = Array.from(
      { length: 200 },
      (_, i) => `export const shared_${i} = "base_${i}"`,
    ).join('\n')
    const editedContent = baseContent.replace('base_50', 'edited_50')
    const seedTurn = makeTurn('seed', [
      { path: 'src/shared.ts', before: baseContent, after: baseContent },
    ])
    const seedStripped = writer.externalizeTurn('task-lru', seedTurn)

    // Turn 2 has 75 unrelated files (>64 cache entries) PLUS a delta referencing src/shared.ts's base.
    const bigFiles = Array.from({ length: 75 }, (_, i) => {
      const body = `// distinct file ${i}\n` + `export const f_${i} = ${i}\n`.repeat(30)
      return { path: `src/file_${i}.ts`, before: body, after: body + `// end ${i}\n` }
    })
    bigFiles.push({ path: 'src/shared.ts', before: baseContent, after: editedContent })
    const bigTurn = makeTurn('big', bigFiles)
    const bigStripped = writer.externalizeTurn('task-lru', bigTurn)

    // Fresh reader: first hydrate seedTurn (caches baseContent), then bigTurn (>64 new blobs evict LRU).
    const reader = new CheckpointBlobs(db)
    expect(reader.hydrateTurn('task-lru', seedStripped)).toEqual(seedTurn)
    expect(reader.hydrateTurn('task-lru', bigStripped)).toEqual(bigTurn)
    db.close()
  })
})
