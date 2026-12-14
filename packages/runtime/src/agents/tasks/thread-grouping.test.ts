import { describe, expect, it } from 'vite-plus/test'
import { openDatabase } from '../../storage/database.js'
import { WorkspaceStore } from '../../storage/workspace.js'
import { ThreadGroupStore } from '../../storage/thread-groups.js'
import {
  linkSubthreadsUnderParent,
  listThreadGroupingTree,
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
})
