import { randomUUID } from 'node:crypto'
import { HttpError } from '../../errors.js'
import type { Services } from '../../services.js'

/** Reassign a Bot job/conversation cleanly to another Bot while preserving full history
 * and auditing the handoff. */
export function moveConversationToBot(
  s: Services,
  input: { taskId: string; targetBotId: string; reason?: string },
): { ok: boolean; taskId: string; previousBotId?: string; targetBotId: string } {
  const workspace = s.store.get()
  const task = workspace.tasks.find((t) => t.id === input.taskId)
  if (!task) throw new HttpError(404, 'Conversation not found.')
  if (task.bot) {
    throw new HttpError(400, 'Cannot move a Bot root thread into another Bot.')
  }
  const targetBot = workspace.tasks.find(
    (t) => t.id === input.targetBotId && t.bot && !t.archivedAt,
  )
  if (!targetBot) throw new HttpError(404, 'Target Bot not found.')

  // An archived Bot conversation belongs to `botConversation`, which decides its parent.
  const previousBotId = task.botConversation?.botId ?? task.botJob?.botId
  if (
    previousBotId === input.targetBotId &&
    (!task.botJob || task.botJob.botId === input.targetBotId)
  ) {
    return { ok: true, taskId: input.taskId, previousBotId, targetBotId: input.targetBotId }
  }

  const now = new Date().toISOString()
  s.store.updateTaskHistory(input.taskId, (current) => ({
    ...current,
    updatedAt: now,
    agentId: targetBot.agentId,
    ...(targetBot.harness ? { harness: targetBot.harness } : {}),
    botJob: {
      ...(current.botJob ?? { runId: current.id }),
      botId: targetBot.id,
    },
    ...(current.botConversation
      ? { botConversation: { ...current.botConversation, botId: targetBot.id } }
      : {}),
    messages: [
      ...current.messages,
      {
        id: randomUUID(),
        role: 'assistant' as const,
        text: `Moved this conversation to Bot "${targetBot.title}"${input.reason?.trim() ? ` (${input.reason.trim()})` : ''}.`,
        createdAt: now,
      },
    ],
  }))

  s.activity.add('task', input.taskId, `Moved conversation to Bot ${targetBot.title}`, {
    previousBotId: previousBotId ?? null,
    targetBotId: targetBot.id,
    reason: input.reason?.trim() || null,
  })
  return {
    ok: true,
    taskId: input.taskId,
    ...(previousBotId ? { previousBotId } : {}),
    targetBotId: targetBot.id,
  }
}
