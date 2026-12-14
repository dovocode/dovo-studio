import { expect, it, vi } from 'vite-plus/test'
import { changedFileFingerprint, type Task } from '@dovo/protocol'
import { openDatabase } from './database.js'
import { WorkspaceStore } from './workspace.js'
import { deferConversationPageCheckpoints } from '../http/support/checkpoint-previews.js'

function thread(): Task {
  return {
    id: 'thread',
    title: 'History',
    repositoryId: '',
    agentId: '',
    status: 'review',
    createdAt: '2026-10-01T00:00:00Z',
    draft: '',
    files: [],
    example: false,
    messages: Array.from({ length: 120 }, (_, index) => ({
      id: `m${index}`,
      role: index % 2 ? 'assistant' : 'user',
      text: `Message ${index}`,
      ...(index % 2 ? { turnId: `t${(index - 1) / 2}` } : {}),
    })),
    turns: Array.from({ length: 60 }, (_, index) => ({
      id: `t${index}`,
      assistantId: `m${index * 2 + 1}`,
      agentId: '',
      provider: 'codex',
      model: '',
      status: 'completed',
      startedAt: '2026-10-01T00:00:00Z',
      finishedAt: '2026-10-01T00:01:00Z',
      tokens: index,
      checkpoint: {
        before: 'before',
        after: 'after',
        omitted: [],
        files: [
          { path: 'file.txt', before: 'a'.repeat(8192), after: 'b'.repeat(8192), viewed: false },
        ],
      },
    })),
  }
}

it('pages retained committed history identically to SQLite without reading or extending the cache', () => {
  const db = openDatabase(':memory:')
  try {
    const writer = new WorkspaceStore(db)
    writer.update((workspace) => ({ ...workspace, tasks: [thread()] }))
    const cold = new WorkspaceStore(db)
    let before: string | undefined
    do {
      const expected = cold.historyPage('thread', before)!
      const reads = vi.spyOn(db, 'prepare')
      const actual = writer.historyPage('thread', before)!
      expect(reads).not.toHaveBeenCalled()
      reads.mockRestore()
      expect(actual).toEqual(expected)
      expect(
        actual.messages.every((message) => writer.task('thread').messages.includes(message)),
      ).toBe(true)
      expect(actual.turns.every((turn) => writer.task('thread').turns?.includes(turn))).toBe(true)
      before = actual.before
    } while (before)
    expect(writer.historyPage('thread', 'missing')).toBeUndefined()
    expect(cold.historyPage('thread', 'missing')).toBeUndefined()
    expect(cold.retainedHistories().tasks).toEqual([])
  } finally {
    db.close()
  }
})

it('keeps retained pages equivalent through streaming, metadata edits and destructive history changes', () => {
  const db = openDatabase(':memory:')
  try {
    const store = new WorkspaceStore(db)
    store.update((workspace) => ({ ...workspace, tasks: [thread()] }))
    for (let frame = 0; frame < 20; frame++) {
      store.updateTaskHistory('thread', (task) => ({
        ...task,
        title: `Frame ${frame}`,
        messages: task.messages.map((message, index) =>
          index === 119 ? { ...message, text: message.text + ' streamed' } : message,
        ),
        turns: task.turns?.map((turn, index) => (index === 59 ? { ...turn, tokens: frame } : turn)),
      }))
      expect(store.historyPage('thread')).toEqual(new WorkspaceStore(db).historyPage('thread'))
    }
    store.updateTaskHistory('thread', (task) => ({
      ...task,
      messages: task.messages.slice(0, 60),
      turns: task.turns?.slice(0, 30),
    }))
    expect(store.historyPage('thread')).toEqual(new WorkspaceStore(db).historyPage('thread'))
    expect(store.historyPage('thread', 'm119')).toBeUndefined()
    store.updateTask('thread', (task) => ({ ...task, title: 'Metadata only' }))
    expect(store.historyPage('thread')).toEqual(new WorkspaceStore(db).historyPage('thread'))
  } finally {
    db.close()
  }
})

it('falls back to bounded SQLite paging after eviction without retaining cold conversations', () => {
  const db = openDatabase(':memory:')
  try {
    const store = new WorkspaceStore(db, undefined, {
      historyBudget: { tasks: 1, bytes: 64 * 1024 * 1024 },
    })
    store.update((workspace) => ({ ...workspace, tasks: [thread(), { ...thread(), id: 'other' }] }))
    expect(store.retainedHistories().tasks).toEqual(['other'])
    expect(store.historyPage('thread')).toEqual(new WorkspaceStore(db).historyPage('thread'))
    expect(store.retainedHistories().tasks).toEqual(['other'])
  } finally {
    db.close()
  }
})

it('does not serve rolled-back streamed history from the retained cache', () => {
  const db = openDatabase(':memory:')
  try {
    const store = new WorkspaceStore(db)
    store.update((workspace) => ({ ...workspace, tasks: [thread()] }))
    const original = store.historyPage('thread')
    expect(() =>
      store.transaction(() => {
        store.updateTaskHistory('thread', (task) => ({
          ...task,
          messages: task.messages.slice(0, 60),
        }))
        expect(store.historyPage('thread')).not.toEqual(original)
        throw new Error('Abort transaction')
      }),
    ).toThrow('Abort transaction')
    expect(store.historyPage('thread')).toEqual(original)
    expect(store.historyPage('thread')).toEqual(new WorkspaceStore(db).historyPage('thread'))
  } finally {
    db.close()
  }
})

it('defers large rewritten checkpoints, backfills turn metadata once, and patches streaming messages in place', () => {
  const db = openDatabase(':memory:')
  try {
    const rewriteBefore =
      Array.from({ length: 800 }, (_, i) => `old-line-${i}-${'a'.repeat(80)}`).join('\n') + '\n'
    const rewriteAfter =
      Array.from({ length: 800 }, (_, i) => `new-line-${i}-${'b'.repeat(80)}`).join('\n') + '\n'
    const largeFile = {
      path: 'rewrite.ts',
      before: rewriteBefore,
      after: rewriteAfter,
      viewed: false,
    }
    const largeThread: Task = {
      ...thread(),
      id: 'large',
      messages: Array.from({ length: 24 }, (_, index) => ({
        id: `m${index}`,
        role: index % 2 ? 'assistant' : 'user',
        text: `Message ${index}`,
        ...(index % 2 ? { turnId: `t${(index - 1) / 2}` } : {}),
      })),
      turns: Array.from({ length: 12 }, (_, index) => ({
        id: `t${index}`,
        assistantId: `m${index * 2 + 1}`,
        agentId: 'codex',
        provider: 'codex' as const,
        model: 'gpt-5',
        status: 'completed' as const,
        startedAt: '2026-10-01T00:00:00Z',
        finishedAt: '2026-10-01T00:01:00Z',
        tokens: 100 + index,
        checkpoint: {
          before: 'before',
          after: 'after',
          omitted: [],
          files: [largeFile],
        },
      })),
    }

    const writer = new WorkspaceStore(db)
    writer.update((workspace) => ({ ...workspace, tasks: [largeThread] }))

    // Simulate a pre-upgrade DB missing conversation_turn_metadata rows.
    db.prepare('DELETE FROM conversation_turn_metadata').run()
    expect(
      (db.prepare('SELECT COUNT(*) AS c FROM conversation_turn_metadata').get() as { c: number }).c,
    ).toBe(0)

    const cold = new WorkspaceStore(db, undefined, {
      historyBudget: { tasks: 1, bytes: 1024 },
    })
    const first = cold.recentHistory(
      'large',
      undefined,
      50,
      deferConversationPageCheckpoints,
      true,
    )!
    expect(first.messages).toHaveLength(24)
    expect(first.turns).toHaveLength(12)
    const deferredFile = first.turns[0]!.checkpoint!.files[0]!
    expect(deferredFile.before).toBe('')
    expect(deferredFile.after).toBe('')
    expect(deferredFile.preview).toEqual({
      kind: 'deferred',
      savedCheckpoint: {
        fingerprint: changedFileFingerprint(largeFile),
        additions: 800,
        deletions: 800,
        whitespaceOnly: false,
      },
    })
    // Backfilled into conversation_turn_metadata so future cold reads never touch raw turn blobs.
    expect(
      (db.prepare('SELECT COUNT(*) AS c FROM conversation_turn_metadata').get() as { c: number }).c,
    ).toBe(12)

    // Authoritative raw turn in conversation_items remains intact for file preview lookups.
    expect(cold.taskTurn('large', 't0')?.checkpoint?.files[0]?.after).toBe(rewriteAfter)

    // Stream updates via updateTaskMessage on an evicted thread without reading raw turns or evicting cache.
    const latestBefore = cold.historyPage('large', undefined, true, true)!
    cold.updateTaskMessage('large', 'm23', (msg) => ({ ...msg, text: `${msg.text} chunk-1` }))
    cold.updateTaskMessage('large', 'm23', (msg) => ({ ...msg, text: `${msg.text} chunk-2` }))
    expect(cold.retainedHistories().tasks).toEqual([])
    const latestAfter = cold.historyPage('large', undefined, true, true)!
    expect(latestAfter.messages.at(-1)?.text).toBe('Message 23 chunk-1 chunk-2')
    // In-place message patch keeps the deferred turns array intact by reference.
    expect(latestAfter.turns).toBe(latestBefore.turns)
    // Authoritative SQLite agrees with the patched cached page.
    expect(latestAfter).toEqual(new WorkspaceStore(db).historyPage('large', undefined, true, true))
  } finally {
    db.close()
  }
})
