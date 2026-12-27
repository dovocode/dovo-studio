import { describe, expect, it } from 'vite-plus/test'
import type { RuntimeSnapshot, Task, ThreadGroup } from '@dovo/protocol'
import { taskCollectionKey, type TaskEntry, type TaskSource } from './task-collection'
import { partitionThreadGroups } from './thread-groups'

function makeTask(id: string, title = `Task ${id}`): Task {
  return {
    id,
    title,
    repositoryId: 'repo-1',
    agentId: 'agent-1',
    execution: 'main',
    status: 'done',
    draft: '',
    example: false,
    messages: [],
    files: [],
    createdAt: '2026-12-20T00:00:00Z',
    updatedAt: '2026-12-20T00:00:00Z',
  }
}

function makeSource(
  runtimeId: string,
  runtimeIdentity: string,
  threadGroups?: ThreadGroup[],
): TaskSource {
  const snapshot = {
    runtimeId: runtimeIdentity,
    ...(threadGroups ? { threadGroupsSupported: true as const, threadGroups } : {}),
  } as unknown as RuntimeSnapshot
  return {
    runtimeId,
    name: `Host ${runtimeId}`,
    online: true,
    snapshot,
    workspace: {
      agents: [],
      repositories: [],
      tasks: [],
      automations: [],
      jobRuns: [],
    } as unknown as TaskSource['workspace'],
  }
}

function makeEntry(source: TaskSource, task: Task): TaskEntry {
  return {
    key: taskCollectionKey(source.runtimeId, task.id),
    task,
    source,
    needsInput: false,
    projectKey: taskCollectionKey(source.runtimeId, task.repositoryId),
    projectName: 'Demo',
  }
}

describe('partitionThreadGroups (s-unused-files-b7)', () => {
  it('returns no sections and keeps entries unchanged for older runtimes without threadGroups', () => {
    const oldSource = makeSource('rt-old', 'identity-old')
    const entries = [makeEntry(oldSource, makeTask('t1')), makeEntry(oldSource, makeTask('t2'))]
    const result = partitionThreadGroups([oldSource], entries)
    expect(result.sections).toEqual([])
    expect(result.ungrouped).toEqual(entries)
  })

  it('groups visible threads with pinned groups first, respects filtering, and avoids duplicates', () => {
    const groups: ThreadGroup[] = [
      {
        id: '11111111-1111-4111-8111-111111111111',
        name: 'Backend cleanup',
        pinned: false,
        color: 'blue',
        members: [{ taskId: 't1' }, { taskId: 't2' }],
        createdAt: '2026-12-20T00:00:00Z',
        updatedAt: '2026-12-20T00:00:00Z',
      },
      {
        id: '22222222-2222-4222-8222-222222222222',
        name: 'Release blockers',
        pinned: true,
        color: 'rose',
        members: [{ taskId: 't3', runtimeId: 'identity-b' }],
        createdAt: '2026-12-20T00:00:00Z',
        updatedAt: '2026-12-20T00:00:00Z',
      },
      {
        id: '33333333-3333-4333-8333-333333333333',
        name: 'Filtered-out group',
        pinned: false,
        members: [{ taskId: 't-filtered-out' }],
        createdAt: '2026-12-20T00:00:00Z',
        updatedAt: '2026-12-20T00:00:00Z',
      },
    ]
    const sourceA = makeSource('profile-a', 'identity-a', groups)
    const sourceB = makeSource('profile-b', 'identity-b')
    const e1 = makeEntry(sourceA, makeTask('t1'))
    const e2 = makeEntry(sourceA, makeTask('t2'))
    const e3 = makeEntry(sourceB, makeTask('t3'))
    const e4 = makeEntry(sourceA, makeTask('t4'))

    const result = partitionThreadGroups([sourceA, sourceB], [e1, e2, e3, e4])
    expect(result.sections.map((s) => s.name)).toEqual(['Release blockers', 'Backend cleanup'])
    expect(result.sections[0]?.tasks.map((e) => e.task.id)).toEqual(['t3'])
    expect(result.sections[0]?.color).toBe('rose')
    expect(result.sections[1]?.tasks.map((e) => e.task.id)).toEqual(['t1', 't2'])
    expect(result.sections[1]?.color).toBe('blue')
    expect(result.ungrouped.map((e) => e.task.id)).toEqual(['t4'])
  })
})
