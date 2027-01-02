import { expect, it } from 'vite-plus/test'
import { runtimeResourceKey, type ThreadGroup } from '@dovo/protocol'
import { groupThreads, threadSectionKey } from './thread-group-section'

const group: ThreadGroup = {
  id: 'group',
  name: 'Release',
  createdAt: '',
  updatedAt: '',
  color: 'default',
  pinned: false,
  members: [{ taskId: 'one' }, { taskId: 'two', runtimeId: 'remote' }, { taskId: 'hidden' }],
}
const local = { key: runtimeResourceKey('a', 'one') }
const other = { key: runtimeResourceKey('b', 'one') }
const remote = { key: runtimeResourceKey('b', 'two') }

it('groups visible members once across computers and keeps ungrouped rows', () => {
  const computers = [
    {
      profile: { id: 'a', connection: {} },
      snapshot: {
        threadGroups: [
          group,
          { ...group, id: 'favorite', pinned: true, members: [{ taskId: 'one' }] },
        ],
      },
    },
    { profile: { id: 'b', connection: {} }, snapshot: { runtimeId: 'remote' } },
  ]
  const rows = [other, remote, local]
  const collapsed = new Set<string>()
  const { sections, ungrouped } = groupThreads(computers, rows, collapsed)
  expect(sections.map((section) => section.tasks)).toEqual([[local], [remote]])
  expect(ungrouped).toEqual([other])
  expect(groupThreads([], [local, other], collapsed)).toEqual({
    sections: [],
    ungrouped: [local, other],
  })
  collapsed.add(threadSectionKey('none', sections[0].key))
  const closed = groupThreads(computers, rows, collapsed)
  expect(closed.sections[0]).toMatchObject({ count: 1, members: [local], tasks: [] })
  expect(closed.ungrouped).toEqual([other])
  collapsed.delete(threadSectionKey('project', sections[0].key))
  expect(groupThreads(computers, rows, collapsed).sections).toEqual(sections)
})

it('shares the pinned and custom section preferences across modes and keeps project keys scoped', () => {
  for (const mode of ['none', 'status', 'project']) {
    expect(threadSectionKey(mode, 'pinned')).toBe('pinned')
    expect(threadSectionKey(mode, 'captains')).toBe('captains')
    expect(threadSectionKey(mode, 'custom-focus')).toBe('custom-focus')
    expect(threadSectionKey(mode, 'custom-id', new Set(['custom-id']))).toBe('custom-id')
  }
  expect(threadSectionKey('project', 'repo')).toBe('project:repo')
})
