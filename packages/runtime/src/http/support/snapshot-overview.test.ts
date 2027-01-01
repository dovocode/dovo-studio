import { expect, it, vi } from 'vite-plus/test'
import {
  taskBudgetUsage,
  summarizeTask,
  type Task,
  type Workspace,
  type ConversationPage,
} from '@dovo/protocol'
import { scopedWorkspace, snapshotWorkspace, pagedSummaryTask } from './snapshot-overview'
import { openDatabase } from '../../storage/database'
import { WorkspaceStore } from '../../storage/workspace'
const task: Task = {
  id: 'thread',
  title: 'Long conversation',
  repositoryId: 'repo',
  agentId: 'agent',
  status: 'review',
  createdAt: '2026-10-01T00:00:00Z',
  draft: '',
  files: [],
  example: false,
  messages: Array.from({ length: 80 }, (_, index) => ({
    id: `m${index}`,
    role: index % 2 ? 'assistant' : 'user',
    text: `Message ${index}`,
  })),
  turns: Array.from({ length: 40 }, (_, index) => ({
    id: `turn${index}`,
    assistantId: `m${index * 2 + 1}`,
    agentId: 'agent',
    provider: 'codex',
    model: '',
    status: 'completed',
    startedAt: '2026-10-01T00:00:00Z',
    finishedAt: '2026-10-01T00:01:00Z',
    tokens: 10,
    ...(index === 0
      ? {
          checkpoint: {
            before: 'before',
            after: 'after',
            files: [{ path: 'file.txt', before: 'before', after: 'after', viewed: false }],
            omitted: [],
          },
        }
      : {}),
  })),
}
const workspace: Workspace = {
  version: 1,
  tasks: [task],
  agents: [],
  repositories: [],
  automations: [],
  runtimeAddress: '',
}
it('negotiates paging without changing legacy snapshots or losing budget and change metadata', () => {
  expect(scopedWorkspace(workspace, [task.id]).tasks[0]).toBe(task)
  const paged = scopedWorkspace(workspace, [task.id], true).tasks[0]!
  expect(paged.messages).toHaveLength(20)
  expect(paged.turns).toHaveLength(10)
  expect(paged.historyBefore).toBe('m60')
  expect(paged.historyTotals?.undoBackupTurnId).toBeUndefined()
  expect(paged.historyTotals?.hasChanges).toBe(true)
  expect(taskBudgetUsage(paged)).toEqual(taskBudgetUsage(task))
  expect(scopedWorkspace(workspace, [task.id], true).tasks[0]).toBe(paged)
  expect(task.messages).toHaveLength(80)
})
it('shares equivalent selections while isolating subscriptions, paging and workspace changes', () => {
  const second = { ...task, id: 'second' }
  const host = { ...workspace, tasks: [task, second] }
  const selected = scopedWorkspace(host, ['thread', 'second'], true)
  expect(scopedWorkspace(host, ['second', 'thread', 'thread'], true)).toBe(selected)
  const firstOnly = scopedWorkspace(host, ['thread'], true)
  expect(firstOnly).not.toBe(selected)
  expect(firstOnly.tasks[1]?.messages).toEqual([])
  expect(scopedWorkspace(host, ['thread', 'second'], false)).not.toBe(selected)
  const changed = { ...host, tasks: [{ ...task, title: 'Changed' }, second] }
  expect(scopedWorkspace(changed, ['thread', 'second'], true)).not.toBe(selected)
  expect(scopedWorkspace(changed, ['thread'], true).tasks[0]?.title).toBe('Changed')
})
it('bounds cached selection variants within a live workspace', () => {
  const host = { ...workspace }
  const original = scopedWorkspace(host, ['thread'], true)
  for (let index = 0; index < 16; index++) scopedWorkspace(host, [`other-${index}`], true)
  expect(scopedWorkspace(host, ['thread'], true)).not.toBe(original)
})

it('projects overview summaries without reading history and preserves aggregate usage', () => {
  const host = { ...workspace, tasks: [summarizeTask(task)] }
  const histories = {
    publicTask: () => {
      throw new Error('Overview must not read complete histories')
    },
    publicCompleteTasks() {
      throw new Error('Overview must not enumerate complete histories')
    },
  }
  const overview = snapshotWorkspace(host, histories, { overview: true })
  expect(overview.tasks[0]?.messages).toEqual([])
  expect(overview.tasks[0]?.turns).toHaveLength(1)
  expect(taskBudgetUsage(overview.tasks[0]!)).toEqual(taskBudgetUsage(task))
  expect(snapshotWorkspace(host, histories, { overview: true })).toBe(overview)
})

it('loads complete history only for subscribed tasks and keeps legacy reads complete', () => {
  const second = { ...task, id: 'second' }
  const host = { ...workspace, tasks: [task, second].map(summarizeTask) }
  const requested: string[] = []
  const histories = {
    publicTask: (id: string) => {
      requested.push(id)
      return id === task.id ? task : second
    },
    *publicCompleteTasks() {
      for (const [index, summary] of host.tasks.entries())
        yield { summary, task: [task, second][index]! }
    },
  }
  const scoped = snapshotWorkspace(host, histories, { taskIds: ['thread'], pagedHistory: true })
  expect(requested).toEqual(['thread'])
  expect(scoped.tasks[0]?.messages).toHaveLength(20)
  expect(scoped.tasks[1]?.messages).toEqual([])
  expect(taskBudgetUsage(scoped.tasks[0]!)).toEqual(taskBudgetUsage(task))
  const legacy = snapshotWorkspace(host, histories, {})
  expect(legacy.tasks[0]).toBe(task)
  expect(legacy.tasks[1]).toBe(second)
  expect(legacy.tasks[0]?.messages).toHaveLength(80)
})

it.each(['plain', 'linked', 'error', 'undone', 'pending', 'pending-error', 'shared'] as const)(
  'builds a database page with identical %s checkpoint and budget totals without full hydration',
  (mode) => {
    const db = openDatabase(':memory:')
    try {
      const checkpoint = task.turns![0]!.checkpoint!
      const source: Task = {
        ...task,
        turns: task.turns!.map((turn, index) =>
          mode === 'shared' && index === 1
            ? { ...turn, checkpoint: { ...checkpoint, sharedCheckout: true } }
            : index !== 0
              ? turn
              : {
                  ...turn,
                  checkpoint:
                    mode === 'linked'
                      ? {
                          ...checkpoint,
                          files: [],
                          linked: [
                            {
                              ...checkpoint,
                              checkoutId: 'other',
                              repositoryId: 'other',
                              directory: '/tmp/other',
                            },
                          ],
                        }
                      : mode === 'pending' || mode === 'pending-error'
                        ? {
                            ...checkpoint,
                            restorePending: true,
                            undone: { at: '2026-10-01T01:00:00Z', backup: 'backup' },
                            ...(mode === 'pending-error' ? { error: 'Capture failed' } : {}),
                          }
                        : mode === 'error'
                          ? { ...checkpoint, error: 'Capture failed' }
                          : mode === 'undone'
                            ? {
                                ...checkpoint,
                                undone: { at: '2026-10-01T01:00:00Z', backup: 'backup' },
                              }
                            : checkpoint,
                },
        ),
      }
      const writer = new WorkspaceStore(db)
      writer.update(() => ({ ...workspace, tasks: [source] }))
      const store = new WorkspaceStore(db)
      const summary = store.publicWorkspace().tasks[0]!
      const readPage = vi.fn<() => ConversationPage>(() => store.historyPage(source.id)!)
      const paged = pagedSummaryTask(db, summary, readPage)
      const expected = scopedWorkspace({ ...workspace, tasks: [source] }, [source.id], true)
        .tasks[0]!
      expect(paged.messages).toEqual(expected.messages)
      expect(paged.turns).toEqual(expected.turns)
      expect(paged.historyBefore).toBe(expected.historyBefore)
      expect(paged.historyTotals).toEqual(expected.historyTotals)
      expect(paged.historyTotals?.undoBackupTurnId).toBe(
        ['pending', 'pending-error', 'undone'].includes(mode) ? 'turn0' : undefined,
      )
      expect(taskBudgetUsage(paged)).toEqual(taskBudgetUsage(source))
      expect(store.retainedHistories().tasks).toEqual([])
      expect(pagedSummaryTask(db, summary, readPage)).toBe(paged)
      expect(readPage).toHaveBeenCalledTimes(1)
    } finally {
      db.close()
    }
  },
)

it('prunes finished delegated subagents from overview snapshots to keep wire payloads compact', () => {
  const parent: Task = { ...task, id: 'parent', status: 'running' }
  const activeWorker: Task = {
    ...task,
    id: 'worker-running',
    status: 'running',
    delegation: {
      parentTaskId: 'parent',
      parentRunId: 'run-parent',
      key: 'w1',
    },
  }
  const finishedWorker: Task = {
    ...task,
    id: 'worker-done',
    status: 'done',
    delegation: {
      parentTaskId: 'parent',
      parentRunId: 'run-parent',
      key: 'w2',
    },
  }
  const failedWorker: Task = {
    ...task,
    id: 'worker-failed',
    status: 'failed',
    delegation: {
      parentTaskId: 'parent',
      parentRunId: 'run-parent',
      key: 'w3',
    },
  }
  const all = [parent, activeWorker, finishedWorker, failedWorker]
  const host = { ...workspace, tasks: all.map(summarizeTask) }
  const histories = {
    publicTask: (id: string) => all.find((item) => item.id === id)!,
    *publicCompleteTasks() {
      for (const [index, summary] of host.tasks.entries()) yield { summary, task: all[index]! }
    },
  }
  const overview = snapshotWorkspace(host, histories, { overview: true })
  expect(overview.tasks.map((item) => item.id)).toEqual(['parent', 'worker-running'])
  const scoped = snapshotWorkspace(host, histories, { taskIds: ['parent'] })
  expect(scoped.tasks.map((item) => item.id)).toEqual([
    'parent',
    'worker-running',
    'worker-done',
    'worker-failed',
  ])
  expect(JSON.stringify(overview).length).toBeLessThan(JSON.stringify(scoped).length)
})

it('backfills conversation_turn_stats for legacy threads and matches full historyTotals', () => {
  const db = openDatabase(':memory:')
  try {
    const source: Task = {
      ...task,
      id: 'legacy-stats',
      messages: Array.from({ length: 44 }, (_, index) => ({
        id: `m${index}`,
        role: index % 2 ? 'assistant' : 'user',
        text: `message ${index}`,
        turnId: `turn${Math.floor(index / 2)}`,
      })),
      turns: Array.from({ length: 22 }, (_, index) => ({
        id: `turn${index}`,
        userId: `m${index * 2}`,
        assistantId: `m${index * 2 + 1}`,
        agentId: 'codex',
        provider: 'codex' as const,
        model: 'gpt-5',
        status: 'completed' as const,
        startedAt: `2026-10-01T00:${String(index).padStart(2, '0')}:00Z`,
        finishedAt: `2026-10-01T00:${String(index).padStart(2, '0')}:30Z`,
        tokens: 100 + index,
      })),
    }
    const writer = new WorkspaceStore(db)
    writer.update(() => ({ ...workspace, tasks: [source] }))
    // Simulate a pre-upgrade database that has conversation_items without materialized stats.
    db.prepare('DELETE FROM conversation_turn_stats').run()
    expect(
      (
        db
          .prepare('SELECT COUNT(*) AS count FROM conversation_turn_stats WHERE task_id = ?')
          .get(source.id) as { count: number }
      ).count,
    ).toBe(0)

    const store = new WorkspaceStore(db)
    const summary = store.publicWorkspace().tasks[0]!
    const paged = pagedSummaryTask(db, summary, () => store.historyPage(source.id)!)
    const expected = scopedWorkspace({ ...workspace, tasks: [source] }, [source.id], true).tasks[0]!
    expect(paged.historyTotals).toEqual(expected.historyTotals)
    expect(
      (
        db
          .prepare('SELECT COUNT(*) AS count FROM conversation_turn_stats WHERE task_id = ?')
          .get(source.id) as { count: number }
      ).count,
    ).toBe(22)
  } finally {
    db.close()
  }
})

it('auto-hydrates linked agentThreadId when a Main Thread is subscribed in scoped snapshots', () => {
  const agentChild: Task = {
    ...task,
    id: 'agent-child',
    title: 'Agent · Main',
    delegation: {
      parentTaskId: 'main-thread',
      parentRunId: 'primary-agent',
      key: 'primary-agent',
      role: 'agent-thread',
    },
  }
  const mainThread: Task = {
    ...task,
    id: 'main-thread',
    title: 'Main thread',
    agentThreadId: agentChild.id,
  }
  const unrelated: Task = {
    ...task,
    id: 'unrelated',
    title: 'Unrelated thread',
  }
  const full = { ...workspace, tasks: [mainThread, agentChild, unrelated] }
  const scopedFull = scopedWorkspace(full, [mainThread.id], true)
  expect(scopedFull.tasks.find((t) => t.id === agentChild.id)?.messages.length).toBeGreaterThan(0)
  expect(scopedFull.tasks.find((t) => t.id === unrelated.id)?.messages).toEqual([])

  const summaryHost = { ...workspace, tasks: full.tasks.map(summarizeTask) }
  const requested: string[] = []
  const histories = {
    publicTask: (id: string) => {
      requested.push(id)
      return full.tasks.find((t) => t.id === id)!
    },
    *publicCompleteTasks() {
      for (const [index, summary] of summaryHost.tasks.entries())
        yield { summary, task: full.tasks[index]! }
    },
  }
  const scopedSummary = snapshotWorkspace(summaryHost, histories, {
    taskIds: [mainThread.id],
    pagedHistory: true,
  })
  expect(requested).toEqual([mainThread.id, agentChild.id])
  expect(scopedSummary.tasks.find((t) => t.id === agentChild.id)?.messages.length).toBeGreaterThan(
    0,
  )
  expect(scopedSummary.tasks.find((t) => t.id === unrelated.id)?.messages).toEqual([])
})

it('strips subagent prompt/result and inactive file lists on unselected wire summaries while preserving selected details', () => {
  const withSubagent: Task = {
    ...task,
    id: 'selected',
    files: [{ path: 'active.ts', viewed: false, before: 'old', after: 'new' }],
    subagents: [
      {
        id: 'w1',
        provider: 'codex',
        name: 'Worker',
        status: 'completed',
        prompt: 'Detailed prompt text',
        result: 'Detailed result text',
        startedAt: '2026-10-01T00:00:00Z',
        updatedAt: '2026-10-01T00:01:00Z',
      },
    ],
  }
  const unselectedActive: Task = {
    ...withSubagent,
    id: 'unselected-active',
  }
  const unselectedArchived: Task = {
    ...withSubagent,
    id: 'unselected-archived',
    archivedAt: '2026-10-02T00:00:00Z',
  }
  const finishedChild: Task = {
    ...withSubagent,
    id: 'finished-child',
    status: 'done',
    delegation: { parentTaskId: 'selected', parentRunId: 'run', key: 'child' },
  }
  const all = [withSubagent, unselectedActive, unselectedArchived, finishedChild]
  const host = { ...workspace, tasks: all.map(summarizeTask) }
  const histories = {
    publicTask: (id: string) => all.find((item) => item.id === id)!,
    *publicCompleteTasks() {
      for (const [index, summary] of host.tasks.entries()) yield { summary, task: all[index]! }
    },
  }
  const scoped = snapshotWorkspace(host, histories, { taskIds: ['selected'], pagedHistory: true })
  expect(scoped.tasks[0]?.subagents?.[0]).toMatchObject({
    prompt: 'Detailed prompt text',
    result: 'Detailed result text',
  })
  expect(scoped.tasks[1]?.subagents?.[0]?.prompt).toBeUndefined()
  expect(scoped.tasks[1]?.subagents?.[0]?.result).toBeUndefined()
  expect(scoped.tasks[1]?.files).toEqual([
    { path: 'active.ts', viewed: false, before: '', after: '' },
  ])
  expect(scoped.tasks[2]?.files).toEqual([])
  expect(scoped.tasks[3]?.files).toEqual([])
})
