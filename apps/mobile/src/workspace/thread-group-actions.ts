import { isSnoozed, taskIsWorking, type RuntimeTask, type Task } from '@dovo/protocol'

export type ThreadGroupAction = 'pin' | 'unpin' | 'settle' | 'reopen' | 'snooze' | 'wake'

type Value = boolean | string | null

export type ThreadGroupChange = {
  readonly runtimeId: string
  readonly computer: string
  readonly taskId: string
  readonly field: 'pinned' | 'archived' | 'snoozedUntil'
  readonly before: Value
  readonly after: Value
}

export type ThreadGroupFailure = { readonly change: ThreadGroupChange; readonly error: string }

const fields = {
  pin: 'pinned',
  unpin: 'pinned',
  settle: 'archived',
  reopen: 'archived',
  snooze: 'snoozedUntil',
  wake: 'snoozedUntil',
} as const

function applies(action: ThreadGroupAction, task: Task, now: number) {
  switch (action) {
    case 'pin':
      return !task.pinned
    case 'unpin':
      return !!task.pinned
    case 'settle':
      return !task.bot && !task.archivedAt && !task.archived && !taskIsWorking(task)
    case 'reopen':
      return !task.bot && !task.archivedAt && !!task.archived
    case 'snooze':
      return !task.bot && !task.archived
    case 'wake':
      return !task.bot && isSnoozed(task, now)
  }
}

/** The threads an action would change. Threads that are already in that state are left alone. */
export function threadGroupChanges(
  action: ThreadGroupAction,
  members: readonly RuntimeTask[],
  now: number,
  until?: string,
): ThreadGroupChange[] {
  if (action === 'snooze' && !until) throw new Error('Choose a snooze duration.')
  const field = fields[action]
  const after =
    action === 'snooze'
      ? until!
      : action === 'wake'
        ? null
        : action === 'pin' || action === 'settle'
  return members
    .filter(({ task }) => !task.replica && !task.example && applies(action, task, now))
    .map(({ runtimeId, runtimeName, task }) => ({
      runtimeId,
      computer: runtimeName,
      taskId: task.id,
      field,
      before: task[field] ?? null,
      after,
    }))
}

/** Offer an action, or its reverse once every thread is already in that state. */
export function threadGroupMenu(members: readonly RuntimeTask[], now: number) {
  const pair = (forward: ThreadGroupAction, back: ThreadGroupAction, until?: string) => {
    const changes = threadGroupChanges(forward, members, now, until).length
    const reverse = threadGroupChanges(back, members, now).length
    return !changes && reverse
      ? { action: back, count: reverse }
      : { action: forward, count: changes }
  }
  const wake = threadGroupChanges('wake', members, now).length
  const snoozable = threadGroupChanges('snooze', members, now, 'later').length
  return [
    pair('pin', 'unpin'),
    pair('settle', 'reopen'),
    wake && wake === snoozable
      ? ({ action: 'wake', count: wake } as const)
      : ({ action: 'snooze', count: snoozable } as const),
  ]
}

/** Every thread is tried, so one failure never stops the rest of the group. */
export async function writeThreadGroup(
  changes: readonly ThreadGroupChange[],
  write: (change: ThreadGroupChange) => Promise<void>,
) {
  const results = await Promise.allSettled(changes.map(async (change) => write(change)))
  const applied: ThreadGroupChange[] = []
  const failed: ThreadGroupFailure[] = []
  results.forEach((result, index) => {
    const change = changes[index]!
    if (result.status === 'fulfilled') applied.push(change)
    else
      failed.push({
        change,
        error: result.reason instanceof Error ? result.reason.message : String(result.reason),
      })
  })
  return { applied, failed }
}

/** The runtime compares `before`, so an undo never replaces an edit made after the action. */
export function reverseThreadGroup(changes: readonly ThreadGroupChange[]): ThreadGroupChange[] {
  return changes.map((change) => ({ ...change, before: change.after, after: change.before }))
}
