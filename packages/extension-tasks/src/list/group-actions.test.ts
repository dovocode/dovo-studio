import { expect, it } from 'vite-plus/test'
import type { Task } from '@dovo/studio-core'
import type { TaskEntry } from './task-collection'
import { groupActionSummary, planGroupAction, undoGroupChange } from './group-actions'

const entry = (id: string, task: Partial<Task> = {}, online = true) =>
  ({ key: id, task: { id, status: 'review', ...task }, source: { online } }) as TaskEntry
const keys = (entries: readonly TaskEntry[]) => entries.map(({ key }) => key)

it('skips threads that already match without counting them as failures', () => {
  const plan = planGroupAction([entry('a'), entry('b', { pinned: true })], { kind: 'pin' })
  expect(keys(plan.targets)).toEqual(['a'])
  expect(plan.skipped).toBe(0)
})

it('settles idle threads and reports running, offline and Bot threads', () => {
  const plan = planGroupAction(
    [
      entry('idle'),
      entry('running', { status: 'running' }),
      entry('offline', {}, false),
      entry('bot', { bot: {} as Task['bot'] }),
    ],
    { kind: 'settle' },
  )
  expect(keys(plan.targets)).toEqual(['idle'])
  expect(plan.skipped).toBe(3)
  expect(plan.changes).toEqual({ archived: true, snoozedUntil: null })
})

it('snoozes a running thread because snooze does not stop work', () => {
  const plan = planGroupAction([entry('running', { status: 'running' })], {
    kind: 'snooze',
    until: '2027-01-01T09:00:00.000Z',
  })
  expect(keys(plan.targets)).toEqual(['running'])
})

it('restores the state from before the action', () => {
  const until = '2027-01-01T09:00:00.000Z'
  expect(
    undoGroupChange(
      { snoozedUntil: '2026-12-30T09:00:00.000Z' },
      { archived: true, snoozedUntil: null },
      { archived: true },
    ),
  ).toEqual({ archived: false, snoozedUntil: '2026-12-30T09:00:00.000Z' })
  expect(undoGroupChange({}, { snoozedUntil: until }, { snoozedUntil: until })).toEqual({
    snoozedUntil: null,
  })
})

it('keeps a later edit when Undo runs', () => {
  expect(undoGroupChange({}, { pinned: true }, { pinned: false })).toBeNull()
})

it('says how many threads changed and why others did not', () => {
  expect(groupActionSummary({ kind: 'snooze', until: '' }, 3, 0)).toEqual({
    title: 'Snoozed 3 threads',
    description: undefined,
  })
  expect(groupActionSummary({ kind: 'settle' }, 1, 1).description).toContain('1 thread could not')
})
