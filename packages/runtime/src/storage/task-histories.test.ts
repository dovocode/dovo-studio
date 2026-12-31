import type Database from 'better-sqlite3'
import { expect, it, vi } from 'vite-plus/test'
import { summarizeTaskHistory, type Task } from '@dovo/protocol'
import { activeTurnAgent } from '../agent-tools/code-access'
import { openDatabase } from './database'
import { WorkspaceStore } from './workspace'

const historyRead = /^SELECT value FROM conversation_items WHERE task_id = \? AND kind = \?/
function task(id: string, size = 3, changes: Partial<Task> = {}): Task {
  return {
    id,
    title: id,
    agentId: '',
    repositoryId: '',
    status: 'review',
    createdAt: '2026-10-01T00:00:00Z',
    draft: '',
    files: [],
    example: false,
    providerLock: 'codex',
    messages: Array.from({ length: size * 2 }, (_, index) => ({
      id: `${id}-${index}`,
      role: index % 2 ? ('assistant' as const) : ('user' as const),
      text: `${id} message ${index}`,
      ...(index % 2 ? { turnId: `${id}-turn-${(index - 1) / 2}` } : {}),
    })),
    turns: Array.from({ length: size }, (_, index) => ({
      id: `${id}-turn-${index}`,
      assistantId: `${id}-${index * 2 + 1}`,
      agentId: 'agent',
      provider: 'codex' as const,
      model: 'model',
      startedAt: '2026-10-01T00:00:00Z',
      finishedAt: '2026-10-01T00:01:00Z',
      status: 'completed' as const,
      tokens: 10,
      checkpoint: {
        before: 'before',
        after: 'after',
        files: [{ path: 'a.ts', before: 'old', after: 'new', viewed: false }],
        omitted: [],
      },
    })),
    ...changes,
  }
}
function seed(db: Database.Database, tasks: Task[]) {
  new WorkspaceStore(db).update((workspace) => ({ ...workspace, tasks }))
}
/** Records each statement's SQL, so tests can tell which histories a store read. */
function recordQueries(db: Database.Database) {
  const sql: string[] = []
  const prepare = db.prepare.bind(db)
  vi.spyOn(db, 'prepare').mockImplementation((source: string) => {
    sql.push(source.replace(/\s+/g, ' ').trim())
    return prepare(source)
  })
  return { reads: () => sql.filter((source) => historyRead.test(source)).length, sql }
}
/** Records the task of every complete history read from SQLite by stores that open afterwards. */
function recordHistoryReads(db: Database.Database) {
  const reads: unknown[] = []
  const prepare = db.prepare.bind(db)
  vi.spyOn(db, 'prepare').mockImplementation((source: string) => {
    const statement = prepare(source)
    if (historyRead.test(source)) {
      const all = statement.all.bind(statement)
      statement.all = (id: unknown, kind: unknown) => {
        if (kind === 'message') reads.push(id)
        return all(id, kind)
      }
    }
    return statement
  })
  return reads
}
function appendWord(store: WorkspaceStore, id: string) {
  store.updateTaskHistory(id, (item) => ({
    ...item,
    messages: item.messages.map((message, index) =>
      index === item.messages.length - 1 ? { ...message, text: `${message.text} word` } : message,
    ),
  }))
}

it('opens without reading any conversation and loads only the task whose history is requested', () => {
  const db = openDatabase(':memory:')
  try {
    const tasks = [task('a'), task('b'), task('c')]
    seed(db, tasks)
    const queries = recordQueries(db)
    const store = new WorkspaceStore(db)
    expect(queries.reads()).toBe(0)
    expect(store.retainedHistories().tasks).toEqual([])
    expect(store.get().tasks.map((item) => 'messages' in item || 'turns' in item)).toEqual([
      false,
      false,
      false,
    ])
    expect(store.taskSummary('b').history).toMatchObject({
      messages: 6,
      turns: 3,
      latestTurn: { id: 'b-turn-2' },
      firstUserText: 'b message 0',
      latestUserText: 'b message 4',
    })
    expect(store.taskSummary('b').history.latestTurn).not.toHaveProperty('checkpoint')
    expect(store.task('b')).toEqual(tasks[1])
    expect(queries.reads()).toBe(1)
    expect(store.retainedHistories().tasks).toEqual(['b'])
    // A retained history is served from memory with a stable identity.
    expect(store.task('b')).toBe(store.task('b'))
    expect(queries.reads()).toBe(1)
    store.updateTask('c', (item) => ({ ...item, pinned: true }))
    expect(queries.reads()).toBe(1)
    expect(store.retainedHistories().tasks).toEqual(['b'])
  } finally {
    db.close()
  }
})

it('evicts the least recently used histories by count and approximate bytes', () => {
  const db = openDatabase(':memory:')
  try {
    seed(db, [task('a'), task('b'), task('c', 40)])
    const counted = new WorkspaceStore(db, undefined, {
      historyBudget: { tasks: 2, bytes: 64 * 1024 * 1024 },
    })
    counted.task('a')
    counted.task('b')
    counted.task('a')
    counted.task('c')
    expect(counted.retainedHistories().tasks).toEqual(['a', 'c'])
    const small = new WorkspaceStore(db, undefined, { historyBudget: { tasks: 10, bytes: 30_000 } })
    small.task('a')
    small.task('b')
    expect(small.retainedHistories().tasks).toEqual(['a', 'b'])
    // Larger than the whole budget: it stays alone as the most recent history.
    const complete = small.task('c')
    expect(small.retainedHistories()).toMatchObject({ tasks: ['c'] })
    expect(small.retainedHistories().bytes).toBeGreaterThan(30_000)
    expect(complete.messages).toHaveLength(80)
    expect(small.task('a')).toEqual(counted.task('a'))
    expect(small.retainedHistories().tasks).toEqual(['a'])
  } finally {
    db.close()
  }
})

it('accounts for large diff excerpts and checkpoint disk contents when retaining histories', () => {
  const db = openDatabase(':memory:')
  try {
    const first = task('a', 1)
    const second = task('b', 1)
    first.messages[0].diffComment = {
      side: 'additions',
      start: 1,
      end: 1,
      excerpt: 'x'.repeat(200_000),
      body: 'comment',
    }
    // One character above U+00FF makes V8 store the whole text at two bytes per character.
    second.turns![0].checkpoint!.files[0].diskContents = `${'x'.repeat(99_999)}→`
    seed(db, [first, second])
    const store = new WorkspaceStore(db, undefined, {
      historyBudget: { tasks: 10, bytes: 300_000 },
    })
    store.task('a')
    expect(store.retainedHistories().bytes).toBeGreaterThan(200_000)
    expect(store.retainedHistories().bytes).toBeLessThan(210_000)
    store.task('b')
    expect(store.retainedHistories().tasks).toEqual(['b'])
    expect(store.retainedHistories().bytes).toBeGreaterThan(200_000)
  } finally {
    db.close()
  }
})

it('reads each running history once while running tasks update in turn', () => {
  const db = openDatabase(':memory:')
  try {
    const ids = ['a', 'b', 'c']
    seed(db, [...ids.map((id) => task(id, 40)), task('idle', 40)])
    const reads = recordHistoryReads(db)
    const store = new WorkspaceStore(db, undefined, { historyBudget: { tasks: 10, bytes: 1_000 } })
    for (const id of ids) store.updateTask(id, (item) => ({ ...item, status: 'running' }))
    for (let round = 0; round < 3; round++)
      for (const id of ids) {
        appendWord(store, id)
        store.task('idle')
      }
    expect(reads.filter((id) => id !== 'idle')).toEqual(ids)
    expect([...store.retainedHistories().tasks].sort()).toEqual([...ids, 'idle'])
    const complete = ids.map((id) => store.task(id))
    expect(complete[0]?.messages.at(-1)?.text).toBe('a message 79 word word word')
    // A metadata update that ends the last turn returns the histories to the idle budget.
    for (const id of ids) store.updateTask(id, (item) => ({ ...item, status: 'review' }))
    expect(store.retainedHistories().tasks).toHaveLength(1)
    expect(ids.map((id) => new WorkspaceStore(db).task(id).messages)).toEqual(
      complete.map((item) => item.messages),
    )
  } finally {
    vi.restoreAllMocks()
    db.close()
  }
})

it('bounds the histories of running tasks and keeps the most recent one', () => {
  const db = openDatabase(':memory:')
  try {
    const ids = ['a', 'b', 'c']
    seed(
      db,
      ids.map((id) => task(id, 40)),
    )
    const retained = (runningBytes: number) => {
      const store = new WorkspaceStore(db, undefined, {
        historyBudget: { tasks: 10, bytes: 1_000, runningBytes },
      })
      for (const id of ids) store.updateTask(id, (item) => ({ ...item, status: 'running' }))
      for (const id of ids) appendWord(store, id)
      const { tasks, bytes } = store.retainedHistories()
      for (const id of ids) store.updateTask(id, (item) => ({ ...item, status: 'review' }))
      return { tasks, bytes }
    }
    const bounded = retained(100_000)
    expect(bounded.tasks).toEqual(['b', 'c'])
    expect(bounded.bytes).toBeLessThan(100_000)
    // Larger than the whole budget: only the most recent history stays.
    expect(retained(1_000).tasks).toEqual(['c'])
  } finally {
    db.close()
  }
})

it('reads a running history again after a rolled-back write and drops it with its task', () => {
  const db = openDatabase(':memory:')
  try {
    seed(db, [task('a', 2), task('b', 2)])
    const reads = recordHistoryReads(db)
    const store = new WorkspaceStore(db)
    for (const id of ['a', 'b']) {
      store.updateTask(id, (item) => ({ ...item, status: 'running' }))
      appendWord(store, id)
    }
    const committed = store.task('a')
    expect(reads).toEqual(['a', 'b'])
    expect(() =>
      store.transaction(() => {
        appendWord(store, 'a')
        throw new Error('Disk full')
      }),
    ).toThrow('Disk full')
    expect(store.task('a')).toEqual(committed)
    expect(reads).toEqual(['a', 'b', 'a'])
    store.update((workspace) => ({
      ...workspace,
      tasks: workspace.tasks.filter((item) => item.id !== 'a'),
    }))
    expect(store.retainedHistories().tasks).toEqual(['b'])
  } finally {
    vi.restoreAllMocks()
    db.close()
  }
})

it('checks the active turn of an agent tool call without reading its history', () => {
  const db = openDatabase(':memory:')
  try {
    const harness = { provider: 'codex', model: 'model', instructions: '', endpoint: '' } as const
    const planned = task('planned', 2, { harness: { ...harness, permission: 'full-access' } })
    planned.messages.push({ id: 'plan', role: 'user', text: 'Plan it', plan: true })
    seed(db, [planned, task('other', 2)])
    const reads = recordHistoryReads(db)
    const store = new WorkspaceStore(db, undefined, { historyBudget: { tasks: 1 } })
    appendWord(store, 'planned')
    store.task('other')
    expect(activeTurnAgent(store, 'planned')).toMatchObject({ permission: 'read-only' })
    expect(reads).toEqual(['planned', 'other'])
    store.updateTaskHistory('planned', (item) => ({
      ...item,
      messages: [...item.messages, { id: 'go', role: 'user', text: 'Implement it' }],
    }))
    store.task('other')
    expect(activeTurnAgent(store, 'planned')).toMatchObject({ permission: 'full-access' })
  } finally {
    vi.restoreAllMocks()
    db.close()
  }
})

it('keeps summaries stable across unrelated updates and restarts, and derives a missing one again', () => {
  const db = openDatabase(':memory:')
  try {
    seed(db, [task('a'), task('b')])
    let store = new WorkspaceStore(db)
    const [a, b] = store.get().tasks
    const publicA = store.publicWorkspace().tasks[0]
    store.updateTaskHistory('b', (item) => ({
      ...item,
      messages: [...item.messages, { id: 'b-new', role: 'user', text: 'More' }],
    }))
    expect(store.get().tasks[0]).toBe(a)
    expect(store.publicWorkspace().tasks[0]).toBe(publicA)
    expect(store.get().tasks[1]).not.toBe(b)
    for (const summary of store.get().tasks)
      expect(summary.history).toEqual(summarizeTaskHistory(store.task(summary.id)))
    const before = store.get().tasks
    store = new WorkspaceStore(db)
    expect(store.get().tasks).toEqual(before)
    db.prepare('DELETE FROM workspace_task_histories WHERE task_id = ?').run('a')
    const queries = recordQueries(db)
    store = new WorkspaceStore(db)
    expect(queries.reads()).toBe(1)
    expect(store.get().tasks).toEqual(before)
    expect(store.retainedHistories().tasks).toEqual([])
    vi.restoreAllMocks()
    expect(db.prepare('SELECT COUNT(*) FROM workspace_task_histories').pluck().get()).toBe(2)
  } finally {
    db.close()
  }
})

it('keeps appends, rewinds and submission receipts complete through restarts and failed commits', () => {
  const db = openDatabase(':memory:')
  try {
    seed(db, [task('a'), task('b')])
    let store = new WorkspaceStore(db)
    const appended = { id: 'a-new', role: 'user' as const, text: 'Next request' }
    store.updateTaskHistory('a', (item) => ({ ...item, messages: [...item.messages, appended] }), {
      id: 'a-new',
      fingerprint: 'request',
    })
    expect(store.taskSubmission('a', 'a-new')).toBe('request')
    expect(store.taskSummary('a').history).toMatchObject({
      messages: 7,
      latestUserText: 'Next request',
    })
    const committed = store.task('a')
    expect(() =>
      store.transaction(() => {
        store.updateTaskHistory('a', (item) => ({
          ...item,
          messages: [...item.messages, { id: 'lost', role: 'user', text: 'Rolled back' }],
        }))
        throw new Error('Disk full')
      }),
    ).toThrow('Disk full')
    expect(store.task('a')).toEqual(committed)
    expect(store.taskSummary('a').history.messages).toBe(7)
    store = new WorkspaceStore(db)
    expect(store.task('a')).toEqual(committed)
    store.updateTaskHistory('a', (item) => ({
      ...item,
      messages: item.messages.slice(0, 2),
      turns: item.turns?.slice(0, 1),
    }))
    expect(store.taskSummary('a')).toMatchObject({
      historyRevision: 1,
      history: { messages: 2, turns: 1, latestTurn: { id: 'a-turn-0' } },
    })
    store = new WorkspaceStore(db)
    expect(store.task('a').messages.map((message) => message.id)).toEqual(['a-0', 'a-1'])
    expect(store.task('a').turns?.map((turn) => turn.id)).toEqual(['a-turn-0'])
    expect(store.task('b')).toEqual(task('b'))
  } finally {
    db.close()
  }
})

it('recovers interrupted turns by reading only the histories that recovery changes', () => {
  const db = openDatabase(':memory:')
  try {
    const running = task('running', 2)
    running.status = 'running'
    running.turns = running.turns?.map((turn, index) =>
      index === 1 ? { ...turn, status: 'running', finishedAt: undefined } : turn,
    )
    seed(db, [
      task('idle'),
      running,
      task('queued', 1, { queue: [{ id: 'q', role: 'user', text: 'Later', createdAt: '' }] }),
    ])
    const queries = recordQueries(db)
    const store = new WorkspaceStore(db)
    expect(queries.reads()).toBe(1)
    expect(store.retainedHistories().tasks).toEqual(['running'])
    expect(store.taskSummary('running')).toMatchObject({
      status: 'failed',
      history: { latestTurn: { status: 'failed' } },
    })
    expect(store.task('running').turns?.[1]).toMatchObject({
      status: 'failed',
      checkpoint: { error: 'Runtime stopped before the after snapshot was captured.' },
    })
    expect(store.taskSummary('queued').queuePaused).toBe(true)
    expect(queries.reads()).toBe(1)
  } finally {
    db.close()
  }
})

it('fails closed when stored history counts disagree with task rows', () => {
  const db = openDatabase(':memory:')
  try {
    seed(db, [task('a'), task('b')])
    db.prepare("DELETE FROM conversation_items WHERE task_id = 'b' AND item_id = 'b-0'").run()
    expect(() => new WorkspaceStore(db)).toThrow('History for b is incomplete')
  } finally {
    db.close()
  }
})

it('rejects edited history facts and new tasks without their complete history', () => {
  const db = openDatabase(':memory:')
  try {
    seed(db, [task('a')])
    const store = new WorkspaceStore(db)
    const summary = store.taskSummary('a')
    expect(() =>
      store.update((workspace) => ({
        ...workspace,
        tasks: [{ ...summary, history: { ...summary.history, messages: 0 } }],
      })),
    ).toThrow('Write the complete history of task a')
    expect(() =>
      store.update((workspace) => ({
        ...workspace,
        tasks: [...workspace.tasks, { ...summary, id: 'copy' }],
      })),
    ).toThrow('Write the complete history of task copy')
    expect(() =>
      store.update((workspace) => ({
        ...workspace,
        tasks: [{ ...summary, ...{ messages: [] } }],
      })),
    ).toThrow('mixes a summary with conversation history')
    expect(store.task('a')).toEqual(task('a'))
  } finally {
    db.close()
  }
})

it('materializes complete public tasks for legacy snapshots without retaining them', () => {
  const db = openDatabase(':memory:')
  try {
    const tasks = [task('a'), task('b')]
    seed(db, tasks)
    const store = new WorkspaceStore(db)
    const complete = [...store.publicCompleteTasks()].map((entry) => entry.task)
    expect(complete).toEqual(tasks)
    expect(store.retainedHistories().tasks).toEqual([])
    expect(store.publicTask('a')).toBe(store.publicTask('a'))
    expect(store.retainedHistories().tasks).toEqual(['a'])
  } finally {
    db.close()
  }
})

it('uses partial conversation indexes for attachmentIds and upgrades legacy non-partial indexes cleanly', () => {
  const db = openDatabase(':memory:')
  try {
    // Simulate a legacy database with non-partial expression indexes before opening WorkspaceStore.
    db.exec(`
      CREATE TABLE conversation_items (
        task_id TEXT NOT NULL, kind TEXT NOT NULL, item_id TEXT NOT NULL,
        ordinal INTEGER NOT NULL, value TEXT NOT NULL, PRIMARY KEY(task_id, kind, item_id));
      CREATE INDEX conversation_items_role_order
        ON conversation_items(task_id, kind, json_extract(value, '$.role'), ordinal DESC);
      CREATE INDEX conversation_items_turn_status_order
        ON conversation_items(task_id, kind, json_extract(value, '$.status'), ordinal DESC);
    `)
    const store = new WorkspaceStore(db)
    const indexes = db
      .prepare(
        "SELECT name, sql FROM sqlite_master WHERE type = 'index' AND name IN ('conversation_items_role_order', 'conversation_items_turn_status_order', 'conversation_items_attachments')",
      )
      .all() as Array<{ name: string; sql: string }>
    expect(indexes).toHaveLength(3)
    for (const idx of indexes) expect(idx.sql).toMatch(/\bWHERE\b/i)

    const plan = db
      .prepare(
        `EXPLAIN QUERY PLAN SELECT DISTINCT json_extract(attachment.value, '$.id') AS id
         FROM conversation_items AS item, json_each(item.value, '$.attachments') AS attachment
         WHERE item.kind = 'message' AND instr(item.value, '"attachments"') > 0 AND id IS NOT NULL`,
      )
      .all() as Array<{ detail: string }>
    expect(plan).toContainEqual(
      expect.objectContaining({
        detail: expect.stringContaining('conversation_items_attachments'),
      }),
    )
    expect(store.messageAttachmentIds()).toEqual(new Set())
  } finally {
    db.close()
  }
})
