import { turnForkResultSchema, turnForkSnapshotPending, type Task } from '@dovo/protocol'
import type { useConfirmation, useStudioHost, WorkspaceContextValue } from '@dovo/studio-core'

/** The computer saves files when a turn ends, so a step can only fork at a turn boundary. */
export function stepForkPoints(
  task: Pick<Task, 'bot' | 'turns' | 'runPhase' | 'activeRunId'> | undefined,
  turnId: string,
) {
  if (!task || task.bot) return {}
  const turns = task.turns ?? []
  const index = turns.findIndex((turn) => turn.id === turnId)
  if (index < 0) return {}
  const turn = turns[index]
  const ended = turn && turn.status !== 'running' && !turnForkSnapshotPending(task, turn)
  return { before: turns[index - 1], after: ended ? turn : undefined }
}

/** Ask first, then open the new thread unless the person moved on in the meantime. */
export async function forkAtTurn(
  {
    request,
    confirm,
    host,
  }: {
    request: WorkspaceContextValue['request']
    confirm: ReturnType<typeof useConfirmation>
    host: ReturnType<typeof useStudioHost>
  },
  taskId: string,
  turnId: string,
  question: { title: string; description: string; details?: string },
) {
  const navigationCurrent = host.taskNavigationGuard?.()
  if (!(await confirm({ ...question, confirmLabel: 'Fork' }))) return
  const result = await request('/api/tasks/fork', { id: taskId, turnId }, turnForkResultSchema)
  if (!navigationCurrent || navigationCurrent())
    host.navigate({
      viewId: 'tasks',
      entityId: result.id,
      ...(result.messageId ? { messageId: result.messageId } : {}),
    })
}
