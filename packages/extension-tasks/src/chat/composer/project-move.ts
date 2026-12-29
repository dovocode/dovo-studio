import { Schema } from 'effect'
import { taskIsWorking } from '@dovo/protocol'
import type { Task } from '@dovo/studio-core'

export const projectMoveSchema = Schema.Struct({ ok: Schema.Boolean })

/** Bots, subthreads and copies follow their owner, so they have no project of their own to change. */
export function canOfferProjectMove(task: Task) {
  return !(
    task.bot ||
    task.delegation ||
    task.replica ||
    task.importedCodexSession ||
    task.importedPiSession ||
    task.archivedAt ||
    task.example
  )
}

/** Why a started thread cannot move now, in the words of the action that unblocks it. */
export function projectMoveIssue(task: Task, connected: boolean) {
  if (!connected) return 'Connect this computer to move the thread.'
  if (taskIsWorking(task) || task.activeRunId)
    return 'Stop or finish the current turn before you move this thread.'
  if (task.queue?.length) return 'Send or remove the queued messages before you move this thread.'
  return null
}

/** What the thread keeps and what it leaves behind. */
export function projectMoveDescription(task: Task) {
  const left = [
    task.execution === 'worktree' || task.existingWorktreePath ? 'worktree' : '',
    task.pullRequest ? 'linked pull request' : '',
  ].filter(Boolean)
  return left.length
    ? `The next turn runs in the local checkout of {value0}. Messages and your draft stay. The thread leaves its ${left.join(' and ')}.`
    : 'The next turn runs in the local checkout of {value0}. Messages and your draft stay.'
}
