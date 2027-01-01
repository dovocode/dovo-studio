import { expect, it } from 'vite-plus/test'
import {
  cachedThread,
  cachedRuntimeThread,
  needsThreadCacheRead,
  recentRuntimeThread,
  rememberRecentRuntimeThread,
  releaseRecentRuntimeThreads,
  retainCachedThreads,
  boundedSnapshotCache,
  writeRuntimeSnapshotCache,
} from './thread-cache.js'
import {
  createRuntimeReadCache,
  runtimeSnapshotCacheSchema,
  type CacheStorage,
} from './read-cache.js'
import { Effect } from 'effect'
import { decode, decodeResult } from '../../shared/schema.js'
import { snapshotSchema } from '../connection/runtime.js'
import type { Task } from '../../workspace.js'
import { taskBudgetUsage } from '../../tasks/task-budget.js'
import { changedFileFingerprint } from '../../scm/review.js'
import { savedCheckpointTextPreview } from '../../scm/repositories/file-previews.js'
import {
  readSavedCheckpointPreview,
  savedCheckpointPreviewKey,
} from './checkpoint-preview-cache.js'
const task = (id: string): Task => ({
  id,
  title: id,
  agentId: '',
  repositoryId: '',
  status: 'draft',
  createdAt: '2026-10-02',
  draft: '',
  example: false,
  messages: [{ id: 'reply', role: 'assistant', text: 'Cached history' }],
  files: [{ path: 'code.ts', viewed: false, before: 'old', after: 'new' }],
})
const snapshot = (tasks: Task[], detailTaskIds?: string[]) =>
  decode(snapshotSchema, {
    revision: 1,
    owner: false,
    detailTaskIds,
    workspace: {
      version: 1,
      runtimeAddress: '',
      agents: [],
      repositories: [],
      tasks,
      automations: [],
    },
    approvals: [],
    questions: [],
    terminals: [],
    runs: [],
    devices: [],
    pendingDevices: [],
  })
it('matches cached file contents by path once and keeps fresh file order and review state', () => {
  const previous = task('review')
  const code = previous.files[0]!
  const added = { ...code, path: 'added.ts', before: '', after: '' }
  const cached = { ...previous, files: [code, { ...code, after: 'duplicate' }] }
  const summary = { ...previous, files: [added, { ...added, path: code.path, viewed: true }] }
  expect(cachedThread(summary, cached).files).toEqual([added, { ...code, viewed: true }])
})
it('retains fresh side-thread provenance and receipts in cached summaries', () => {
  const previous = task('child')
  const sideThread: NonNullable<Task['sideThread']> = {
    parentTaskId: 'parent',
    objective: 'Review',
    contextMessageCount: 0,
    parentHistoryRevision: 0,
    contextHash: 'hash',
    source: 'head',
    permissionCeiling: { provider: 'codex', permission: 'ask' },
    broughtBackThrough: 'turn',
  }
  const fresh = { ...previous, messages: [], sideThread }
  expect(cachedThread(fresh, previous).sideThread).toEqual(sideThread)
  expect(boundedSnapshotCache(snapshot([fresh])).workspace.tasks[0]?.sideThread).toEqual(sideThread)
})
it('accepts legacy snapshots and preserves the Undo capability through snapshot caching', () => {
  const legacy = snapshot([task('a')])
  expect(legacy.taskListUndoSupported).toBeUndefined()
  const supported = decode(snapshotSchema, { ...legacy, taskListUndoSupported: true })
  expect(boundedSnapshotCache(supported).taskListUndoSupported).toBe(true)
  expect(decodeResult(snapshotSchema, { ...legacy, taskListUndoSupported: false }).success).toBe(
    false,
  )
  expect(decodeResult(snapshotSchema, { ...legacy, taskListUndoSupported: 'true' }).success).toBe(
    false,
  )
})
it('shares the bounded decoded writer replica without restoring removed history or another cache binding', async () => {
  const entries = new Map<string, string>()
  const storage: CacheStorage = {
    async getItem(key) {
      return entries.get(key) ?? null
    },
    async setItem(key, value) {
      entries.set(key, value)
    },
    async removeItem(key) {
      entries.delete(key)
    },
    async removePrefix(prefix) {
      for (const key of entries.keys()) if (key.startsWith(prefix)) entries.delete(key)
    },
  }
  const cache = createRuntimeReadCache(
    { address: 'http://host', token: 'one' },
    storage,
    async (value) => value,
  )
  const other = createRuntimeReadCache(
    { address: 'http://host', token: 'two' },
    storage,
    async (value) => value,
  )
  try {
    const saved = { ...snapshot([task('a')], ['a']), taskListUndoSupported: true as const }
    await Effect.runPromise(
      writeRuntimeSnapshotCache(cache, { snapshot: saved, lastSeen: null, pulls: null }),
    )
    expect(
      (await cache.read('snapshot', runtimeSnapshotCacheSchema))?.value.snapshot
        .taskListUndoSupported,
    ).toBe(true)
    expect(cachedRuntimeThread(cache, 'a')).toBe(saved.workspace.tasks[0])
    expect(needsThreadCacheRead(cache, true, false)).toBe(false)
    expect(needsThreadCacheRead(cache, false, false)).toBe(true)
    expect(needsThreadCacheRead(cache, true, true)).toBe(true)
    expect(needsThreadCacheRead(other, true, false)).toBe(true)
    expect(cachedRuntimeThread(other, 'a')).toBeUndefined()
    await cache.close()
    expect(cachedRuntimeThread(cache, 'a')).toBeUndefined()
    const reopened = createRuntimeReadCache(
      { address: 'http://host', token: 'one' },
      storage,
      async (value) => value,
    )
    await Effect.runPromise(
      writeRuntimeSnapshotCache(reopened, { snapshot: saved, lastSeen: null, pulls: null }),
    )
    await Effect.runPromise(
      writeRuntimeSnapshotCache(reopened, {
        snapshot: snapshot([{ ...task('a'), historyRevision: 1, messages: [] }], []),
        lastSeen: null,
        pulls: null,
      }),
    )
    expect(
      (await reopened.read('snapshot', runtimeSnapshotCacheSchema))?.value.snapshot
        .taskListUndoSupported,
    ).toBeUndefined()
    expect(cachedRuntimeThread(reopened, 'a')).toBeUndefined()
    await reopened.close()
  } finally {
    await cache.close()
    await other.close()
  }
})
it('bounds persisted thread details while preserving metadata and prioritizing the latest selections', () => {
  const tasks = Array.from({ length: 30 }, (_, index) => task(String(index)))
  const bounded = boundedSnapshotCache(snapshot(tasks, tasks.map((task) => task.id).reverse()))
  expect(bounded.detailTaskIds).toHaveLength(20)
  expect(bounded.detailTaskIds?.[0]).toBe('29')
  expect(bounded.workspace.tasks).toHaveLength(30)
  expect(bounded.workspace.tasks[0]?.messages).toEqual([])
  expect(bounded.workspace.tasks.at(-1)?.messages).toEqual(tasks.at(-1)?.messages)
  const huge = boundedSnapshotCache(
    snapshot(
      [
        {
          ...task('large'),
          messages: [{ id: 'huge', role: 'assistant', text: 'x'.repeat(9 * 1024 * 1024) }],
        },
      ],
      ['large'],
    ),
  )
  expect(huge.detailTaskIds).toEqual([])
  expect(huge.workspace.tasks[0]?.title).toBe('large')
})

it('preserves matching inline checkpoint text when a paired runtime starts sending descriptors', async () => {
  const entries = new Map<string, string>()
  const storage: CacheStorage = {
    async getItem(key) {
      return entries.get(key) ?? null
    },
    async setItem(key, value) {
      entries.set(key, value)
    },
    async removeItem(key) {
      entries.delete(key)
    },
    async removePrefix(prefix) {
      for (const key of entries.keys()) if (key.startsWith(prefix)) entries.delete(key)
    },
  }
  const connection = { address: 'http://host', token: 'paired' }
  const cache = createRuntimeReadCache(connection, storage, async (value) => value)
  const inline = { path: 'source.ts', before: 'old\n', after: 'new\n', viewed: false }
  const stale = { ...inline, path: 'stale.ts' }
  const fingerprint = changedFileFingerprint(inline)
  const descriptor = {
    ...inline,
    before: '',
    after: '',
    preview: {
      kind: 'deferred' as const,
      savedCheckpoint: { fingerprint, additions: 1, deletions: 1, whitespaceOnly: false },
    },
  }
  const withFiles = (files: Task['files']): Task => ({
    ...task('task'),
    turns: [
      {
        id: 'turn',
        assistantId: 'reply',
        agentId: '',
        provider: 'codex',
        model: '',
        status: 'completed',
        startedAt: '2026-10-02',
        checkpoint: { before: 'old', after: 'new', files, omitted: [] },
      },
    ],
  })
  await Effect.runPromise(
    writeRuntimeSnapshotCache(cache, {
      snapshot: snapshot([withFiles([inline, stale])], ['task']),
      lastSeen: null,
      pulls: null,
    }),
  )
  const compact = snapshot([withFiles([descriptor, { ...descriptor, path: stale.path }])], ['task'])
  await Effect.runPromise(
    writeRuntimeSnapshotCache(cache, {
      snapshot: { ...compact, savedCheckpointPreviewSupported: true },
      lastSeen: null,
      pulls: null,
    }),
  )
  await cache.close()
  const reopened = createRuntimeReadCache(connection, storage, async (value) => value)
  try {
    const saved = await reopened.read('snapshot', runtimeSnapshotCacheSchema)
    expect(saved?.value.snapshot.workspace.tasks[0]?.turns?.[0]?.checkpoint?.files[0]).toEqual(
      descriptor,
    )
    expect(
      await readSavedCheckpointPreview(
        reopened,
        savedCheckpointPreviewKey('task', 'turn', undefined, inline.path, fingerprint),
        undefined,
      ),
    ).toMatchObject({ before: { text: inline.before }, after: { text: inline.after } })
    expect(
      await readSavedCheckpointPreview(
        reopened,
        savedCheckpointPreviewKey('task', 'turn', undefined, stale.path, fingerprint),
        undefined,
      ),
    ).toBeNull()
    await reopened.close()
    const livePreview = savedCheckpointTextPreview(inline)
    let loadedCount = 0
    expect(
      await readSavedCheckpointPreview(
        reopened,
        savedCheckpointPreviewKey('task', 'turn', undefined, stale.path, fingerprint),
        async () => {
          loadedCount++
          return livePreview
        },
      ),
    ).toEqual(livePreview)
    expect(loadedCount).toBe(1)
  } finally {
    await reopened.close()
  }
})
it('retains cached history without restoring deleted tasks or overwriting fresh drafts and status', () => {
  const old = snapshot([{ ...task('a'), historyBefore: 'm60' }, task('deleted')])
  const shell = { ...task('a'), title: 'New title', draft: 'New draft', messages: [] }
  const next = snapshot([shell, { ...task('new'), messages: [] }], [])
  const cached = retainCachedThreads(old, next)
  expect(cached.workspace.tasks.map((task) => task.id)).toEqual(['a', 'new'])
  expect(cached.detailTaskIds).toEqual(['a'])
  expect(cached.workspace.tasks[0]).toMatchObject({
    title: 'New title',
    draft: 'New draft',
    messages: task('a').messages,
    historyBefore: 'm60',
  })
  expect(next.workspace.tasks[0]?.messages).toEqual([])
  const authoritative = snapshot([{ ...shell, messages: [] }], ['a'])
  expect(retainCachedThreads(cached, authoritative).workspace.tasks[0]?.messages).toEqual([])
})
it('keeps current file metadata and side-chat drafts when adding cached content', () => {
  const previous = task('a')
  previous.sideChats = [
    {
      id: 'chat',
      title: 'Chat',
      draft: 'old',
      createdAt: '2026-10-02',
      messages: [
        {
          id: 'q',
          question: 'Why?',
          answer: 'Because',
          status: 'completed',
          createdAt: '2026-10-02',
        },
      ],
    },
  ]
  const summary = {
    ...previous,
    files: [{ path: 'code.ts', viewed: true, before: '', after: '' }],
    sideChats: [{ ...previous.sideChats[0]!, draft: 'new draft', messages: [] }],
  }
  const combined = cachedThread(summary, previous)
  expect(combined.files).toEqual([{ ...previous.files[0], viewed: true }])
  expect(combined.sideChats?.[0]).toMatchObject({
    draft: 'new draft',
    messages: previous.sideChats[0]?.messages,
  })
})
it('retains message-owned turns beside latest-only summaries without double-counting budgets', () => {
  const turns: NonNullable<Task['turns']> = Array.from({ length: 4 }, (_, index) => ({
    id: `turn-${index}`,
    assistantId: `reply-${index}`,
    agentId: 'agent',
    provider: 'codex',
    model: 'model',
    status: 'completed',
    startedAt: `2026-10-02T12:0${index}:00Z`,
    finishedAt: `2026-10-02T12:0${index + 1}:00Z`,
    tokens: (index + 1) * 100,
    checkpoint: { before: `before-${index}`, after: `after-${index}`, files: [], omitted: [] },
  }))
  const previous: Task = {
    ...task('a'),
    turns: turns.slice(0, 3),
    messages: turns.slice(0, 3).map((turn) => ({
      id: turn.assistantId,
      role: 'assistant',
      text: turn.id,
    })),
    historyBefore: 'earlier-request',
  }
  const summary: Task = {
    ...previous,
    messages: [],
    turns: [{ ...turns[2]!, tokens: 350, checkpoint: undefined }],
    historyTotals: {
      tokens: 300,
      milliseconds: 120000,
      hasChanges: true,
      undoableTurnId: 'turn-1',
    },
  }
  const combined = cachedThread(summary, previous)
  expect(combined.turns?.map((turn) => turn.id)).toEqual(['turn-0', 'turn-1', 'turn-2'])
  expect(combined.turns?.[0]).toBe(previous.turns?.[0])
  expect(combined.turns?.[2]).toMatchObject({ tokens: 350, checkpoint: turns[2]!.checkpoint })
  expect(combined.messages).toBe(previous.messages)
  expect(combined.historyBefore).toBe(previous.historyBefore)
  expect(taskBudgetUsage(combined)).toEqual(taskBudgetUsage(summary))
  expect(combined.historyTotals).toEqual({
    tokens: 0,
    milliseconds: 0,
    hasChanges: true,
    undoableTurnId: 'turn-1',
  })
  // Repeated summary updates must subtract from fresh aggregate totals, not the adjusted cache.
  expect(taskBudgetUsage(cachedThread(summary, combined))).toEqual(taskBudgetUsage(summary))

  const latest = { ...turns[3]!, checkpoint: undefined }
  const advanced = {
    ...summary,
    turns: [latest],
    historyTotals: { tokens: 600, milliseconds: 180000, hasChanges: true },
  }
  const retained = cachedThread(advanced, previous)
  expect(retained.messages).toBe(previous.messages)
  expect(retained.messages.some((message) => message.id === latest.assistantId)).toBe(false)
  expect(retained.turns?.map((turn) => turn.id)).toEqual(turns.map((turn) => turn.id))
  expect(taskBudgetUsage(retained)).toEqual(taskBudgetUsage(advanced))
})
it('keeps budgets for unloaded turns and merges fresh checkpoint metadata', () => {
  const older = {
    id: 'older',
    assistantId: 'older-reply',
    agentId: 'agent',
    provider: 'codex' as const,
    model: 'model',
    status: 'completed' as const,
    startedAt: '2026-10-02T12:00:00Z',
    finishedAt: '2026-10-02T12:01:00Z',
    tokens: 100,
  }
  const owned = { ...older, id: 'owned', assistantId: 'not-retained', tokens: 200 }
  const latest = { ...older, id: 'latest', assistantId: 'reply', tokens: 300 }
  const previous: Task = {
    ...task('a'),
    messages: [
      ...task('a').messages,
      { id: 'prompt', role: 'user', text: 'Owned', turnId: owned.id },
    ],
    turns: [older, owned, { ...latest, checkpoint: { before: 'stale', files: [], omitted: [] } }],
  }
  const summary: Task = {
    ...previous,
    messages: [],
    turns: [{ ...latest, checkpoint: { before: 'fresh', files: [], omitted: [] } }],
    historyTotals: { tokens: 300, milliseconds: 120000, hasChanges: false },
  }
  const combined = cachedThread(summary, previous)
  expect(combined.turns?.map((turn) => turn.id)).toEqual(['owned', 'latest'])
  expect(combined.turns?.at(-1)?.checkpoint?.before).toBe('fresh')
  expect(combined.historyTotals).toEqual({ tokens: 100, milliseconds: 60000, hasChanges: false })
  expect(taskBudgetUsage(combined)).toEqual(taskBudgetUsage(summary))
  const unknown = cachedThread(
    { ...summary, historyTotals: { ...summary.historyTotals!, tokens: undefined } },
    {
      ...previous,
      turns: previous.turns?.map((turn) => ({ ...turn, tokens: undefined })),
    },
  )
  expect(unknown.historyTotals?.tokens).toBeUndefined()
})
it('invalidates cached running turns absent from a newer latest-only summary and its detail marker', () => {
  const running: NonNullable<Task['turns']>[number] = {
    id: 'running',
    assistantId: 'reply',
    agentId: 'agent',
    provider: 'codex',
    model: 'model',
    status: 'running',
    startedAt: '2026-10-02T12:00:00Z',
    tokens: 100,
  }
  const previous: Task = { ...task('a'), status: 'running', turns: [running] }
  const latest = {
    ...running,
    id: 'latest',
    assistantId: 'new-reply',
    startedAt: '2026-10-02T12:02:00Z',
    tokens: 300,
  }
  const summary: Task = {
    ...previous,
    status: 'review',
    messages: [],
    turns: [{ ...latest, status: 'completed', finishedAt: '2026-10-02T12:03:00Z' }],
    historyTotals: { tokens: 200, milliseconds: 120000, hasChanges: false },
  }
  expect(cachedThread(summary, previous)).toBe(summary)
  const retained = retainCachedThreads(snapshot([previous], ['a']), snapshot([summary], []))
  expect(retained.detailTaskIds).toEqual([])
  expect(retained.workspace.tasks[0]).toMatchObject({
    status: 'review',
    messages: [],
    turns: summary.turns,
    historyTotals: summary.historyTotals,
  })
  expect(taskBudgetUsage(retained.workspace.tasks[0]!)).toEqual(taskBudgetUsage(summary))

  // Legacy summaries include all turns, so their authoritative outcomes safely replace
  // cached running metadata and preserve the cached messages and loaded marker.
  const legacy: Task = {
    ...summary,
    turns: [
      { ...running, status: 'completed', finishedAt: '2026-10-02T12:02:00Z', tokens: 200 },
      ...summary.turns!,
    ],
    historyTotals: undefined,
  }
  const compatible = cachedThread(legacy, previous)
  expect(compatible.messages).toBe(previous.messages)
  expect(compatible.turns?.[0]).toMatchObject({ status: 'completed', tokens: 200 })
  expect(taskBudgetUsage(compatible)).toEqual(taskBudgetUsage(legacy))
  expect(
    retainCachedThreads(snapshot([previous], ['a']), snapshot([legacy], [])).detailTaskIds,
  ).toEqual(['a'])
  // A still-running latest turn remains authoritative when it is explicitly present.
  expect(cachedThread({ ...previous, messages: [] }, previous).messages).toBe(previous.messages)
})
it('invalidates cached content and its loaded marker when a summary reports removed history', () => {
  const previous = { ...task('a'), historyRevision: 0 }
  const summary = { ...previous, messages: [], historyRevision: 1 }
  expect(cachedThread(summary, previous)).toBe(summary)
  const retained = retainCachedThreads(snapshot([previous], ['a']), snapshot([summary], []))
  expect(retained.detailTaskIds).toEqual([])
  expect(retained.workspace.tasks[0]?.messages).toEqual([])
  expect(retained.workspace.tasks[0]?.historyRevision).toBe(1)
})

it('refreshes unchanged snapshots with small metadata writes, retries failures and rejects stale stamps', async () => {
  const entries = new Map<string, string>()
  const writes: string[] = []
  let fail = false
  const storage: CacheStorage = {
    async getItem(key) {
      return entries.get(key) ?? null
    },
    async setItem(key, value) {
      if (fail && key.endsWith('.snapshot-freshness')) throw new Error('Disk unavailable')
      writes.push(key)
      entries.set(key, value)
    },
    async removeItem(key) {
      entries.delete(key)
    },
    async removePrefix(prefix) {
      for (const key of entries.keys()) if (key.startsWith(prefix)) entries.delete(key)
    },
  }
  const client = createRuntimeReadCache(
    { address: 'http://freshness.local', token: 'device' },
    storage,
    async (value) => value,
  )
  const first = snapshot([task('a')], ['a'])
  const save = (lastSeen: string, next = first) =>
    Effect.runPromise(writeRuntimeSnapshotCache(client, { snapshot: next, lastSeen, pulls: null }))
  try {
    await save('2026-10-25T12:00:00Z')
    const initial = writes.filter((key) => key.endsWith('.snapshot')).length
    await save('2026-10-25T12:01:00Z')
    expect(writes.filter((key) => key.endsWith('.snapshot'))).toHaveLength(initial)
    expect((await client.read('snapshot', runtimeSnapshotCacheSchema))?.value.lastSeen).toBe(
      '2026-10-25T12:01:00Z',
    )
    const count = writes.length
    await save('2026-10-25T12:01:00Z')
    expect(writes).toHaveLength(count)
    fail = true
    await expect(save('2026-10-25T12:02:00Z')).rejects.toThrow('Disk unavailable')
    fail = false
    await save('2026-10-25T12:02:00Z')
    expect((await client.read('snapshot', runtimeSnapshotCacheSchema))?.value.lastSeen).toBe(
      '2026-10-25T12:02:00Z',
    )
    const next = snapshot([{ ...task('a'), title: 'Changed' }], ['a'])
    await save('2026-10-25T12:03:00Z', next)
    const read = await client.read('snapshot', runtimeSnapshotCacheSchema)
    expect(read?.value.lastSeen).toBe('2026-10-25T12:03:00Z')
    expect(read?.value.snapshot.workspace.tasks[0]?.title).toBe('Changed')
    expect(writes.filter((key) => key.endsWith('.snapshot'))).toHaveLength(initial + 1)
  } finally {
    await client.close()
  }
})

it('retains a bounded 32-thread synchronous in-memory LRU per read cache and clears on close', async () => {
  const store = new Map<string, string>()
  const storage: CacheStorage = {
    getItem: async (key) => store.get(key) ?? null,
    setItem: async (key, value) => void store.set(key, value),
    removeItem: async (key) => void store.delete(key),
    removePrefix: async (prefix) => {
      for (const key of store.keys()) if (key.startsWith(prefix)) store.delete(key)
    },
  }
  const cache = createRuntimeReadCache(
    { address: 'http://lru.local', token: 'device' },
    storage,
    async (value) => value,
  )
  try {
    for (let i = 0; i < 35; i++) rememberRecentRuntimeThread(cache, task(`t-${i}`))
    expect(recentRuntimeThread(cache, 't-0')).toBeUndefined()
    expect(recentRuntimeThread(cache, 't-2')).toBeUndefined()
    expect(recentRuntimeThread(cache, 't-3')?.id).toBe('t-3')
    expect(recentRuntimeThread(cache, 't-34')?.id).toBe('t-34')
    const saved = task('t-34')
    await Effect.runPromise(
      writeRuntimeSnapshotCache(cache, {
        snapshot: snapshot([saved]),
        lastSeen: null,
        pulls: null,
      }),
    )
    const disk = new Map(store)
    releaseRecentRuntimeThreads(cache)
    expect(recentRuntimeThread(cache, 't-34')).toBeUndefined()
    expect(cachedRuntimeThread(cache, 't-34')?.messages).toEqual(saved.messages)
    expect(store).toEqual(disk)
    rememberRecentRuntimeThread(cache, saved)
    expect(recentRuntimeThread(cache, 't-34')).toBe(saved)
    await cache.close()
    expect(recentRuntimeThread(cache, 't-34')).toBeUndefined()
  } finally {
    await cache.close()
  }
})

it('bounds recent thread byte retention including legacy inline checkpoints and linked checkpoints', async () => {
  const store = new Map<string, string>()
  const storage: CacheStorage = {
    getItem: async (key) => store.get(key) ?? null,
    setItem: async (key, value) => void store.set(key, value),
    removeItem: async (key) => void store.delete(key),
    removePrefix: async (prefix) => {
      for (const key of store.keys()) if (key.startsWith(prefix)) store.delete(key)
    },
  }
  const cache = createRuntimeReadCache(
    { address: 'http://recent-bytes.local', token: 'device' },
    storage,
    async (value) => value,
  )
  const legacyCheckpointTask = (id: string, payloadBytes: number, linked = false): Task => ({
    ...task(id),
    turns: [
      {
        id: `${id}-turn`,
        assistantId: 'reply',
        agentId: 'agent',
        provider: 'codex',
        model: 'model',
        status: 'completed',
        startedAt: '2026-10-02T12:00:00Z',
        checkpoint: {
          before: 'base',
          after: 'head',
          files: linked
            ? []
            : [{ path: 'legacy.ts', viewed: false, before: 'a'.repeat(payloadBytes), after: '' }],
          omitted: [],
          ...(linked
            ? {
                linked: [
                  {
                    checkoutId: 'linked-1',
                    repositoryId: 'repo-2',
                    directory: '/repo-2',
                    before: 'base',
                    after: 'head',
                    files: [
                      {
                        path: 'linked.ts',
                        viewed: false,
                        before: '',
                        after: 'b'.repeat(payloadBytes),
                      },
                    ],
                    omitted: [],
                  },
                ],
              }
            : {}),
        },
      },
    ],
  })
  try {
    // 3 MiB each: third thread pushes total over 8 MiB and evicts oldest; reading refreshes LRU.
    const first = legacyCheckpointTask('first', 3 * 1024 * 1024)
    const second = legacyCheckpointTask('second', 3 * 1024 * 1024, true)
    const third = legacyCheckpointTask('third', 3 * 1024 * 1024)
    rememberRecentRuntimeThread(cache, first)
    rememberRecentRuntimeThread(cache, second)
    // Touch 'first' so 'second' becomes the LRU candidate.
    expect(recentRuntimeThread(cache, 'first')).toBe(first)
    rememberRecentRuntimeThread(cache, third)
    expect(recentRuntimeThread(cache, 'second')).toBeUndefined()
    expect(recentRuntimeThread(cache, 'first')).toBe(first)
    expect(recentRuntimeThread(cache, 'third')).toBe(third)

    // Oversized legacy inline checkpoint (> 8 MiB) is not retained and evicts any stale copy of the same id.
    const oversized = legacyCheckpointTask('first', 9 * 1024 * 1024)
    rememberRecentRuntimeThread(cache, oversized)
    expect(recentRuntimeThread(cache, 'first')).toBeUndefined()
    expect(recentRuntimeThread(cache, 'third')).toBe(third)

    // retainCachedThreads also accounts for live detailTaskIds bytes including legacy inline checkpoints.
    const liveLarge = legacyCheckpointTask('live', 6 * 1024 * 1024)
    const retained = retainCachedThreads(
      snapshot([first, second], ['first', 'second']),
      snapshot(
        [
          liveLarge,
          { ...first, messages: [], turns: undefined },
          { ...second, messages: [], turns: undefined },
        ],
        ['live'],
      ),
    )
    expect(retained.detailTaskIds).toEqual(['live'])
  } finally {
    await cache.close()
  }
})

it('merges fresher recent threads into snapshot writes and invalidates stale or deleted recent entries', async () => {
  const store = new Map<string, string>()
  const storage: CacheStorage = {
    getItem: async (key) => store.get(key) ?? null,
    setItem: async (key, value) => void store.set(key, value),
    removeItem: async (key) => void store.delete(key),
    removePrefix: async (prefix) => {
      for (const key of store.keys()) if (key.startsWith(prefix)) store.delete(key)
    },
  }
  const cache = createRuntimeReadCache(
    { address: 'http://fresh-recent.local', token: 'device' },
    storage,
    async (value) => value,
  )
  try {
    const aV1: Task = {
      ...task('a'),
      messages: [{ id: 'm1', role: 'assistant', text: 'First message' }],
    }
    const aV2: Task = {
      ...task('a'),
      messages: [
        { id: 'm1', role: 'assistant', text: 'First message' },
        { id: 'm2', role: 'assistant', text: 'Fresher live message' },
      ],
    }
    const b: Task = task('b')
    // Persist initial snapshot with A v1 and B.
    const initial = snapshot([aV1, b], ['a', 'b'])
    await Effect.runPromise(
      writeRuntimeSnapshotCache(cache, {
        snapshot: initial,
        lastSeen: '2026-10-25T12:00:00Z',
        pulls: null,
      }),
    )
    // User streams A v2 live, switches to B before the periodic writer runs.
    rememberRecentRuntimeThread(cache, aV2)
    const onB = snapshot([{ ...aV2, messages: [] }, b], ['b'])
    await Effect.runPromise(
      writeRuntimeSnapshotCache(cache, {
        snapshot: onB,
        lastSeen: '2026-10-25T12:00:05Z',
        pulls: null,
      }),
    )
    // Persisted snapshot must retain fresher A v2 instead of regressing to A v1.
    expect(cachedRuntimeThread(cache, 'a')?.messages).toEqual(aV2.messages)
    const persisted = await cache.read('snapshot', runtimeSnapshotCacheSchema)
    expect(
      persisted?.value.snapshot.workspace.tasks.find((item) => item.id === 'a')?.messages,
    ).toEqual(aV2.messages)

    // When a newer authoritative snapshot updates A (or bumps historyRevision / deletes A), recentThreads syncs.
    const aV3: Task = {
      ...aV2,
      messages: [...aV2.messages, { id: 'm3', role: 'assistant', text: 'Authoritative update' }],
    }
    await Effect.runPromise(
      writeRuntimeSnapshotCache(cache, {
        snapshot: snapshot([aV3, b], ['a']),
        lastSeen: '2026-10-25T12:00:10Z',
        pulls: null,
      }),
    )
    expect(recentRuntimeThread(cache, 'a')?.messages).toEqual(aV3.messages)

    // Bumping historyRevision invalidates stale recentThreads entry.
    await Effect.runPromise(
      writeRuntimeSnapshotCache(cache, {
        snapshot: snapshot([{ ...aV3, historyRevision: 1, messages: [] }, b], ['b']),
        lastSeen: '2026-10-25T12:00:15Z',
        pulls: null,
      }),
    )
    expect(recentRuntimeThread(cache, 'a')).toBeUndefined()

    // Deleting a task invalidates its recentThreads entry.
    rememberRecentRuntimeThread(cache, b)
    await Effect.runPromise(
      writeRuntimeSnapshotCache(cache, {
        snapshot: snapshot([], []),
        lastSeen: '2026-10-25T12:00:20Z',
        pulls: null,
      }),
    )
    expect(recentRuntimeThread(cache, 'b')).toBeUndefined()
  } finally {
    await cache.close()
  }
})

it('does not let an in-flight snapshot write overwrite a newer live recent thread', async () => {
  const store = new Map<string, string>()
  let releaseRead = () => {}
  let readStarted = () => {}
  const entered = new Promise<void>((resolve) => {
    readStarted = resolve
  })
  const gate = new Promise<void>((resolve) => {
    releaseRead = resolve
  })
  let delayFirstRead = true
  const storage: CacheStorage = {
    async getItem(key) {
      if (delayFirstRead && key.endsWith('.snapshot')) {
        delayFirstRead = false
        readStarted()
        await gate
      }
      return store.get(key) ?? null
    },
    setItem: async (key, value) => void store.set(key, value),
    removeItem: async (key) => void store.delete(key),
    removePrefix: async (prefix) => {
      for (const key of store.keys()) if (key.startsWith(prefix)) store.delete(key)
    },
  }
  const cache = createRuntimeReadCache(
    { address: 'http://race-recent.local', token: 'device' },
    storage,
    async (value) => value,
  )
  try {
    const older: Task = {
      ...task('a'),
      messages: [{ id: 'm1', role: 'assistant', text: 'Older' }],
    }
    const newer: Task = {
      ...task('a'),
      messages: [
        { id: 'm1', role: 'assistant', text: 'Older' },
        { id: 'm2', role: 'assistant', text: 'Newer live' },
      ],
    }
    const pendingWrite = Effect.runPromise(
      writeRuntimeSnapshotCache(cache, {
        snapshot: snapshot([older], ['a']),
        lastSeen: '2026-10-25T12:00:00Z',
        pulls: null,
      }),
    )
    await entered
    rememberRecentRuntimeThread(cache, newer)
    releaseRead()
    await pendingWrite
    expect(recentRuntimeThread(cache, 'a')).toBe(newer)
  } finally {
    await cache.close()
  }
})

it('strips subagent prompts and inactive file lists on non-kept cached tasks while restoring them from cache', () => {
  const rich: Task = {
    ...task('kept'),
    subagents: [
      {
        id: 'child',
        provider: 'codex',
        name: 'Worker',
        status: 'completed',
        prompt: 'Long prompt',
        result: 'Long result',
        startedAt: '2026-10-02T00:00:00Z',
        updatedAt: '2026-10-02T00:01:00Z',
      },
    ],
  }
  const archived: Task = {
    ...rich,
    id: 'archived',
    archivedAt: '2026-10-02T00:05:00Z',
  }
  const bounded = boundedSnapshotCache(snapshot([rich, archived], ['kept']))
  expect(bounded.workspace.tasks[0]?.subagents?.[0]).toMatchObject({
    prompt: 'Long prompt',
    result: 'Long result',
  })
  expect(bounded.workspace.tasks[1]?.subagents?.[0]?.prompt).toBeUndefined()
  expect(bounded.workspace.tasks[1]?.subagents?.[0]?.result).toBeUndefined()
  expect(bounded.workspace.tasks[1]?.files).toEqual([])
  const restored = cachedThread(bounded.workspace.tasks[1]!, archived)
  expect(restored.subagents?.[0]).toMatchObject({
    prompt: 'Long prompt',
    result: 'Long result',
  })
  expect(restored.files).toEqual(archived.files)
})
