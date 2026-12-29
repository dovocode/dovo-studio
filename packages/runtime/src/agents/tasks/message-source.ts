import type { MessageSource, TaskSummary } from '@dovo/protocol'

/** Outside an active turn the previous reply may have nothing to do with this instruction. */
export function sendingReply(task: Pick<TaskSummary, 'history'>) {
  const turn = task.history.latestTurn
  return turn?.status === 'running' ? { messageId: turn.assistantId } : {}
}

export function localThreadMessageSource(task: TaskSummary): MessageSource {
  return {
    kind: 'thread',
    runtimeId: 'local',
    threadId: task.id,
    title: task.title.slice(0, 400),
    ...(task.bot ? { senderKind: 'bot' as const } : {}),
    ...sendingReply(task),
  }
}
