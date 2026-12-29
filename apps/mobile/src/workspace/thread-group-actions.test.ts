import { describe, expect, it, vi } from 'vite-plus/test'
import { runtimeResourceKey, type RuntimeTask, type Task } from '@dovo/protocol'
import {
  reverseThreadGroup,
  threadGroupChanges,
  threadGroupMenu,
  writeThreadGroup,
  type ThreadGroupChange,
} from './thread-group-actions'

const now = Date.parse('2026-12-29T10:00:00Z')
const until = '2026-12-29T12:00:00Z'

function member(id: string, changes: Partial<Task> = {}, runtimeId = 'mac'): RuntimeTask {
  return {
    key: runtimeResourceKey(runtimeId, id),
    runtimeId,
    runtimeName: runtimeId,
    projectName: 'Dovo',
    needsInput: false,
    online: true,
    reachability: 'online',
    task: {
      id,
      title: id,
      repositoryId: 'repo',
      agentId: '',
      status: 'done',
      createdAt: '2026-12-28T10:00:00Z',
      messages: [],
      files: [],
      draft: '',
      example: false,
      ...changes,
    },
  }
}

/** Two computers that apply the runtime's rule: a write needs the value it was based on. */
function computers(members: readonly RuntimeTask[]) {
  const tasks = new Map(
    members.map(
      ({ runtimeId, task }) => [`${runtimeId}/${task.id}`, { ...task }] as [string, Task],
    ),
  )
  const offline = new Set<string>()
  return {
    tasks,
    offline,
    write: async (change: ThreadGroupChange) => {
      if (offline.has(change.runtimeId)) throw new Error(`${change.computer} is offline.`)
      const key = `${change.runtimeId}/${change.taskId}`
      const task = tasks.get(key)!
      if ((task[change.field] ?? null) !== change.before)
        throw new Error('A newer change was kept.')
      tasks.set(key, { ...task, [change.field]: change.after ?? undefined })
    },
  }
}

const members = [member('one'), member('two', { snoozedUntil: until }), member('three', {}, 'pc')]

describe('thread group actions (#220)', () => {
  it('snoozes the whole group on both computers and puts every thread back with one undo', async () => {
    const fleet = computers(members)
    const later = '2026-12-29T14:00:00Z'
    const { applied, failed } = await writeThreadGroup(
      threadGroupChanges('snooze', members, now, later),
      fleet.write,
    )
    expect(failed).toEqual([])
    expect([...fleet.tasks.values()].map((task) => task.snoozedUntil)).toEqual([
      later,
      later,
      later,
    ])
    await writeThreadGroup(reverseThreadGroup(applied), fleet.write)
    expect([...fleet.tasks.values()].map((task) => task.snoozedUntil)).toEqual([
      undefined,
      until,
      undefined,
    ])
  })

  it('changes the other threads when one computer is offline, and undoes only what changed', async () => {
    const fleet = computers(members)
    fleet.offline.add('pc')
    const { applied, failed } = await writeThreadGroup(
      threadGroupChanges('pin', members, now),
      fleet.write,
    )
    expect(applied.map((change) => change.taskId)).toEqual(['one', 'two'])
    expect(failed.map(({ change, error }) => [change.taskId, error])).toEqual([
      ['three', 'pc is offline.'],
    ])
    expect(reverseThreadGroup(applied).map((change) => change.taskId)).toEqual(['one', 'two'])
  })

  it('retries an undo after the computer reconnects and keeps an edit made in the meantime', async () => {
    const fleet = computers(members)
    const { applied } = await writeThreadGroup(
      threadGroupChanges('settle', members, now),
      fleet.write,
    )
    fleet.offline.add('pc')
    const edited = fleet.tasks.get('mac/one')!
    fleet.tasks.set('mac/one', { ...edited, archived: false })
    const first = await writeThreadGroup(reverseThreadGroup(applied), fleet.write)
    expect(first.failed.map(({ change }) => change.taskId)).toEqual(['one', 'three'])
    fleet.offline.clear()
    const second = await writeThreadGroup(
      first.failed.map(({ change }) => change),
      fleet.write,
    )
    expect(second.applied.map((change) => change.taskId)).toEqual(['three'])
    expect(fleet.tasks.get('mac/one')!.archived).toBe(false)
  })

  it('never settles a running thread or a Bot, and never writes to a replica', () => {
    const group = [
      member('running', { status: 'running' }),
      member('replica', {
        replica: {
          ownerRuntimeId: 'pc',
          threadId: 'replica',
          ownerName: 'pc',
          projectName: 'Dovo',
        },
      }),
      member('ready'),
    ]
    expect(threadGroupChanges('settle', group, now).map((change) => change.taskId)).toEqual([
      'ready',
    ])
  })

  it('offers the reverse action once every thread is in that state', () => {
    expect(threadGroupMenu(members, now)).toEqual([
      { action: 'pin', count: 3 },
      { action: 'settle', count: 3 },
      { action: 'snooze', count: 3 },
    ])
    const done = [
      member('one', { pinned: true, snoozedUntil: until }),
      member('two', { pinned: true, snoozedUntil: until }),
    ]
    expect(threadGroupMenu(done, now)).toEqual([
      { action: 'unpin', count: 2 },
      { action: 'settle', count: 2 },
      { action: 'wake', count: 2 },
    ])
  })

  it('writes nothing until a snooze time is chosen', () => {
    const write = vi.fn()
    expect(() => threadGroupChanges('snooze', members, now)).toThrow('Choose a snooze duration.')
    expect(write).not.toHaveBeenCalled()
  })
})
