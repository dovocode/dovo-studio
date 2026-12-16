import { describe, expect, it } from 'vite-plus/test'
import { openDatabase } from '../../storage/database.js'
import { WorkspaceStore } from '../../storage/workspace.js'
import { ThreadGroupStore } from '../../storage/thread-groups.js'
import {
  linkSubthreadsUnderParent,
  listThreadGroupingTree,
  promoteSubthreadsToNormal,
  runThreadGroupingTool,
  unlinkSubthreadsFromParent,
} from './thread-grouping.js'
import type { Services } from '../../services.js'

function createMockServices(): Services {
  const db = openDatabase(':memory:')
  const store = new WorkspaceStore(db)
  const now = '2026-12-11T19:00:00Z'
  store.update((w) => ({
    ...w,
    tasks: [
      {
        id: 'parent-1',
        title: 'Main feature',
        repositoryId: 'repo-1',
        agentId: 'agent-1',
        execution: 'worktree',
        status: 'review',
        draft: '',
        example: false,
        messages: [],
        files: [],
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'sub-1',
        title: 'API endpoints',
        repositoryId: 'repo-1',
        agentId: 'agent-1',
        execution: 'worktree',
        status: 'done',
        draft: '',
        example: false,
        messages: [],
        files: [],
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'sub-2',
        title: 'UI polish',
        repositoryId: 'repo-1',
        agentId: 'agent-1',
        execution: 'worktree',
        status: 'running',
        draft: '',
        example: false,
        messages: [],
        files: [],
        createdAt: now,
        updatedAt: now,
      },
    ],
  }))
  const threadGroups = new ThreadGroupStore(db)
  return { store, threadGroups } as unknown as Services
}

describe('Thread parent linking & thread_grouping MCP tool', () => {
  it('links normal threads under a parent, rejects cycles, and unlinks cleanly', () => {
    const s = createMockServices()
    const linked = linkSubthreadsUnderParent(s, {
      taskIds: ['sub-1', 'sub-2'],
      parentTaskId: 'parent-1',
      label: 'Feature slice',
    })
    expect(linked.linkedTaskIds).toEqual(['sub-1', 'sub-2'])

    // Linking parent-1 under sub-1 would create a cycle -> throws 409
    expect(() =>
      linkSubthreadsUnderParent(s, { taskIds: ['parent-1'], parentTaskId: 'sub-1' }),
    ).toThrow(/cycle/i)

    const tree = listThreadGroupingTree(s, { rootTaskId: 'parent-1' })
    expect(tree.subthreadsByParent['parent-1']?.map((t) => t.taskId)).toEqual(['sub-1', 'sub-2'])
    expect(tree.subthreadsByParent['parent-1']?.[0]?.label).toBe('Feature slice')

    // Unlink sub-2 back to top-level
    const unlinked = unlinkSubthreadsFromParent(s, { taskIds: ['sub-2'] })
    expect(unlinked.unlinkedTaskIds).toEqual(['sub-2'])
    const after = listThreadGroupingTree(s, { rootTaskId: 'parent-1' })
    expect(after.subthreadsByParent['parent-1']?.map((t) => t.taskId)).toEqual(['sub-1'])
  })

  it('supports all thread_grouping MCP actions (link/unlink/list_tree + named groups)', () => {
    const s = createMockServices()

    // Link under callerTaskId by default when parentTaskId is omitted
    const res = runThreadGroupingTool(s, 'parent-1', {
      action: 'link_subthreads',
      taskIds: ['sub-1'],
      label: 'Backend',
    }) as { linkedTaskIds: string[]; parentTaskId: string }
    expect(res.parentTaskId).toBe('parent-1')
    expect(res.linkedTaskIds).toEqual(['sub-1'])

    // Create, update, list, and delete a named thread group via MCP
    const created = runThreadGroupingTool(s, 'parent-1', {
      action: 'create_group',
      name: 'Release v2',
      pinned: true,
      members: [{ taskId: 'parent-1' }, { taskId: 'sub-2' }],
    }) as { group: { id: string; name: string; pinned: boolean } }
    expect(created.group.name).toBe('Release v2')
    expect(created.group.pinned).toBe(true)

    const updated = runThreadGroupingTool(s, 'parent-1', {
      action: 'update_group',
      groupId: created.group.id,
      name: 'Release v2.1',
    }) as { group: { name: string } }
    expect(updated.group.name).toBe('Release v2.1')

    const listed = runThreadGroupingTool(s, 'parent-1', { action: 'list_tree' }) as {
      groups: Array<{ id: string }>
      subthreadsByParent: Record<string, unknown[]>
    }
    expect(listed.groups).toHaveLength(1)
    expect(listed.subthreadsByParent['parent-1']).toHaveLength(1)

    const deleted = runThreadGroupingTool(s, 'parent-1', {
      action: 'delete_group',
      groupId: created.group.id,
    }) as { ok: boolean }
    expect(deleted.ok).toBe(true)

    const unlinked = runThreadGroupingTool(s, 'parent-1', {
      action: 'unlink_subthreads',
      taskIds: ['sub-1'],
    }) as { unlinkedTaskIds: string[] }
    expect(unlinked.unlinkedTaskIds).toEqual(['sub-1'])
  })

  it('removes a deleted local task atomically across groups while preserving remote entries and refreshing cache', () => {
    const s = createMockServices()
    const g1 = s.threadGroups.create({
      name: 'Group A',
      members: [{ taskId: 'sub-1' }, { taskId: 'sub-2' }],
    })
    const g2 = s.threadGroups.create({
      name: 'Group B',
      members: [
        { taskId: 'sub-1' },
        { taskId: 'sub-1', runtimeId: 'remote-mac' },
        { taskId: 'parent-1' },
      ],
    })
    const g3 = s.threadGroups.create({
      name: 'Group C',
      members: [{ taskId: 'parent-1' }],
    })
    expect(s.threadGroups.list()).toHaveLength(3)
    expect(s.threadGroups.get(g1.id)?.members).toHaveLength(2)

    const revBefore = s.threadGroups.revision
    s.threadGroups.removeTask('sub-1')
    expect(s.threadGroups.revision).toBe(revBefore + 1)
    expect(s.threadGroups.get(g1.id)?.members).toEqual([{ taskId: 'sub-2' }])
    expect(s.threadGroups.get(g2.id)?.members).toEqual([
      { taskId: 'sub-1', runtimeId: 'remote-mac' },
      { taskId: 'parent-1' },
    ])
    expect(s.threadGroups.get(g3.id)?.members).toEqual([{ taskId: 'parent-1' }])

    // Removing a task not in any group is a no-op and does not bump revision
    const revAfter = s.threadGroups.revision
    s.threadGroups.removeTask('sub-1')
    expect(s.threadGroups.revision).toBe(revAfter)
  })

  it('promotes sideThread, delegation, spawnParent, and groupedParent subthreads to normal threads and enforces running/question guards', () => {
    const s = createMockServices()
    const now = '2026-12-16T12:00:00Z'
    const defaultAgent = s.store.get().agents[0]
    const agentId = defaultAgent?.id ?? 'agent-1'
    const ceiling = {
      provider: defaultAgent?.provider ?? ('claude' as const),
      permission: defaultAgent?.permission ?? ('ask' as const),
      ...(defaultAgent?.approvalPolicy ? { approvalPolicy: defaultAgent.approvalPolicy } : {}),
      ...(defaultAgent?.sandboxMode ? { sandboxMode: defaultAgent.sandboxMode } : {}),
    }
    s.store.update((w) => ({
      ...w,
      agents: w.agents.length
        ? w.agents
        : [
            {
              id: agentId,
              name: 'Claude',
              provider: 'claude' as const,
              model: '',
              instructions: '',
              endpoint: '',
              permission: 'ask' as const,
            },
          ],
      tasks: [
        {
          ...w.tasks[0]!,
          agentId,
          threadWatches: [
            {
              runtimeId: 'local',
              threadId: 'deleg-idle',
              relation: 'spawned',
              status: 'completed',
              delegated: true,
              offline: false,
              startedAt: now,
              computerName: 'This computer',
            },
          ],
        },
        w.tasks[1]!,
        w.tasks[2]!,
        {
          id: 'side-idle',
          title: 'Side investigation',
          repositoryId: 'repo-1',
          agentId,
          execution: 'worktree',
          status: 'review',
          draft: 'unsent note',
          example: false,
          messages: [],
          files: [],
          forkedFrom: { taskId: 'parent-1', title: 'Main feature' },
          sideThread: {
            parentTaskId: 'parent-1',
            objective: 'Check perf',
            contextMessageCount: 0,
            parentHistoryRevision: 0,
            contextHash: 'h',
            source: 'head',
            permissionCeiling: ceiling,
          },
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'deleg-idle',
          title: 'Delegated worker',
          repositoryId: 'repo-1',
          agentId,
          execution: 'worktree',
          status: 'done',
          draft: '',
          example: false,
          messages: [],
          files: [],
          coordinationDepth: 1,
          delegation: {
            parentTaskId: 'parent-1',
            parentRunId: 'run-1',
            key: 'worker-1',
          },
          spawnParent: { runtimeId: 'rt-local', threadId: 'parent-1', title: 'Main feature' },
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'deleg-running',
          title: 'Active worker',
          repositoryId: 'repo-1',
          agentId,
          execution: 'worktree',
          status: 'running',
          draft: '',
          example: false,
          messages: [],
          files: [],
          delegation: {
            parentTaskId: 'parent-1',
            parentRunId: 'run-2',
            key: 'worker-2',
          },
          createdAt: now,
          updatedAt: now,
        },
      ],
    }))

    // Running delegated subthread is blocked (409) without mutating anything.
    expect(() => promoteSubthreadsToNormal(s, { taskIds: ['deleg-running'] })).toThrow(
      /Wait for this subthread/i,
    )

    // Pending parent-routed question blocks promotion.
    ;(
      s as unknown as { questions: { list: () => Array<{ taskId: string; routing?: string }> } }
    ).questions = {
      list: () => [{ taskId: 'deleg-idle', routing: 'parent' }],
    }
    expect(() => promoteSubthreadsToNormal(s, { taskIds: ['deleg-idle'] })).toThrow(
      /parent-routed question/i,
    )
    ;(
      s as unknown as { questions: { list: () => Array<{ taskId: string; routing?: string }> } }
    ).questions = { list: () => [] }

    // Promoting idle sideThread + delegation clears all parent links & parent inline watch.
    const promoted = promoteSubthreadsToNormal(s, { taskIds: ['side-idle', 'deleg-idle'] })
    expect(promoted.promotedTaskIds).toEqual(['side-idle', 'deleg-idle'])
    expect(promoted.removedLinksByTaskId['side-idle']).toEqual(['sideThread'])
    expect(promoted.removedLinksByTaskId['deleg-idle']).toEqual([
      'delegation',
      'spawnParent',
      'parentWatch',
    ])
    expect(promoted.previousParentsByTaskId['side-idle']).toEqual({ parentTaskId: 'parent-1' })

    const afterSide = s.store.get().tasks.find((t) => t.id === 'side-idle')!
    const afterDeleg = s.store.get().tasks.find((t) => t.id === 'deleg-idle')!
    const afterParent = s.store.get().tasks.find((t) => t.id === 'parent-1')!
    expect(afterSide.sideThread).toBeUndefined()
    expect(afterSide.forkedFrom).toBeUndefined()
    expect(afterSide.draft).toBe('unsent note')
    expect(afterDeleg.delegation).toBeUndefined()
    expect(afterDeleg.spawnParent).toBeUndefined()
    expect(afterDeleg.coordinationDepth).toBeUndefined()
    expect(afterParent.threadWatches).toBeUndefined()

    // Idempotent second call succeeds as a no-op.
    const second = promoteSubthreadsToNormal(s, { taskIds: ['side-idle'] })
    expect(second.promotedTaskIds).toEqual([])

    // Also works via MCP thread_grouping `promote_subthread` and `detach_subthread` actions.
    linkSubthreadsUnderParent(s, { taskIds: ['sub-1'], parentTaskId: 'parent-1' })
    const viaMcp = runThreadGroupingTool(s, 'sub-1', { action: 'promote_subthread' }) as {
      promotedTaskIds: string[]
    }
    expect(viaMcp.promotedTaskIds).toEqual(['sub-1'])
    expect(s.store.get().tasks.find((t) => t.id === 'sub-1')?.groupedParent).toBeUndefined()

    linkSubthreadsUnderParent(s, { taskIds: ['sub-1'], parentTaskId: 'parent-1' })
    const viaDetachAlias = runThreadGroupingTool(s, 'parent-1', {
      action: 'detach_subthread',
      taskIds: ['sub-1'],
    }) as { promotedTaskIds: string[] }
    expect(viaDetachAlias.promotedTaskIds).toEqual(['sub-1'])
    expect(s.store.get().tasks.find((t) => t.id === 'sub-1')?.groupedParent).toBeUndefined()
  })
})
