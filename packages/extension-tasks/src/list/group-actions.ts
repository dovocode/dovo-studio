import type { Task } from '@dovo/studio-core'
import { taskIsWorking } from '@dovo/protocol'
import type { TaskEntry } from './task-collection'
import type { TaskRowChanges } from './task-row-actions'

export type GroupAction =
  | { kind: 'pin' | 'unpin' | 'settle' | 'unsnooze' }
  | { kind: 'snooze'; until: string }

type GroupState = Pick<Task, 'pinned' | 'archived' | 'snoozedUntil'>
type GroupChange = Pick<TaskRowChanges, 'pinned' | 'archived' | 'snoozedUntil'>

const changes = (action: GroupAction): GroupChange => {
  if (action.kind === 'pin') return { pinned: true }
  if (action.kind === 'unpin') return { pinned: false }
  if (action.kind === 'settle') return { archived: true, snoozedUntil: null }
  return { snoozedUntil: action.kind === 'snooze' ? action.until : null }
}

const fields = (change: GroupChange) => Object.keys(change) as (keyof GroupState)[]
const same = (a: unknown, b: unknown) => (a || null) === (b || null)

/** The threads a group action changes, and what each needs to go back. */
export function planGroupAction(entries: readonly TaskEntry[], action: GroupAction) {
  const next = changes(action)
  const targets = entries.flatMap((entry) => {
    const { task, source } = entry
    if (fields(next).every((field) => same(task[field], next[field]))) return []
    const blocked =
      !source.online ||
      !!task.replica ||
      !!task.bot ||
      !!task.archivedAt ||
      (action.kind === 'settle' && taskIsWorking(task)) ||
      (action.kind === 'snooze' && !!task.archived)
    return [{ entry, blocked }]
  })
  return {
    changes: next,
    targets: targets.filter((target) => !target.blocked).map(({ entry }) => entry),
    skipped: targets.filter((target) => target.blocked).length,
  }
}

/** Restore only values that still hold what this action wrote, so later edits stay. */
export function undoGroupChange(
  before: GroupState,
  written: GroupChange,
  current: GroupState,
): GroupChange | null {
  if (fields(written).some((field) => !same(current[field], written[field]))) return null
  return {
    ...('pinned' in written && { pinned: !!before.pinned }),
    ...('archived' in written && { archived: !!before.archived }),
    ...('snoozedUntil' in written && { snoozedUntil: before.snoozedUntil ?? null }),
  }
}

const verbs = { pin: 'Pinned', unpin: 'Unpinned', settle: 'Settled', snooze: 'Snoozed' } as const
export function groupActionSummary(action: GroupAction, done: number, skipped: number) {
  const verb = action.kind === 'unsnooze' ? 'Unsnoozed' : verbs[action.kind]
  return {
    title: `${verb} ${done} ${done === 1 ? 'thread' : 'threads'}`,
    description: skipped
      ? `${skipped} ${skipped === 1 ? 'thread' : 'threads'} could not change. Running, offline and Bot threads stay as they are.`
      : undefined,
  }
}
