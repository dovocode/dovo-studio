import { randomUUID } from 'node:crypto'
import {
  buildContextBreakdown,
  checkModelFit,
  estimateTokensFromText,
  type ContextCategoryBreakdown,
  type ModelFitCheck,
} from '@dovo/protocol'
import { HttpError } from '../../errors.js'
import type { Services } from '../../services.js'

/** Compute per-category context token breakdown (system, MCP tool schemas, files/attachments,
 * conversation history) for a thread. */
export function computeTaskContextBreakdown(
  s: Services,
  taskId: string,
  options?: { contextLimit?: number },
): ContextCategoryBreakdown {
  const task = s.store.task(taskId)
  if (!task) throw new HttpError(404, 'Thread not found.')

  const baseSystemText = [
    task.bot ? JSON.stringify(task.bot) : '',
    task.title ?? '',
    task.repositoryId ?? '',
  ].join('\n')
  const systemTokens = Math.max(800, estimateTokensFromText(baseSystemText))

  const mcpServersCount = s.mcpGateway.list().length
  const mcpToolSchemaTokens = mcpServersCount * 650

  let fileTokens = 0
  for (const file of task.files) {
    fileTokens +=
      estimateTokensFromText(file.path) + estimateTokensFromText(file.after || file.before || '')
  }
  let historyTokens = 0
  let savedTranscriptBytes = 0
  for (const msg of task.messages) {
    historyTokens += estimateTokensFromText(msg.text)
    savedTranscriptBytes += Buffer.byteLength(msg.text, 'utf8')
    if (msg.attachments?.length) {
      for (const att of msg.attachments) {
        fileTokens += Math.min(8000, Math.max(120, Math.ceil((att.size ?? 1024) / 4)))
        savedTranscriptBytes += Math.max(0, att.size ?? 0)
      }
    }
  }
  const activeCompactions =
    s.competitive?.listSelectiveCompactions(taskId).filter((record) => !record.restored) ?? []
  const replacedIds = new Set(activeCompactions.flatMap((record) => record.replacedMessageIds))
  let nextHandoverBytes = 0
  for (const record of activeCompactions) {
    nextHandoverBytes += Buffer.byteLength(record.summaryText, 'utf8')
  }
  for (const msg of task.messages) {
    if (replacedIds.has(msg.id)) continue
    nextHandoverBytes += Buffer.byteLength(msg.text, 'utf8')
  }
  const activeSessionTokens = task.contextUsage?.used
  const compactionNote =
    activeCompactions.length > 0 && task.sessionId
      ? 'Selective compaction shrinks future handovers and fresh sessions; tokens already cached in this resumed provider session remain until reset.'
      : undefined

  return buildContextBreakdown({
    systemTokens,
    mcpToolSchemaTokens,
    fileTokens,
    historyTokens,
    contextLimit: options?.contextLimit,
    savedTranscriptBytes,
    nextHandoverBytes,
    ...(activeSessionTokens !== undefined ? { activeSessionTokens } : {}),
    ...(activeCompactions.length > 0 ? { activeCompactionCount: activeCompactions.length } : {}),
    ...(compactionNote ? { compactionNote } : {}),
  })
}

export function checkTaskModelFit(
  s: Services,
  input: { taskId: string; modelContextLimit: number; tpmLimit?: number },
): { breakdown: ContextCategoryBreakdown; fit: ModelFitCheck } {
  const breakdown = computeTaskContextBreakdown(s, input.taskId, {
    contextLimit: input.modelContextLimit,
  })
  const fit = checkModelFit({
    totalTokens: breakdown.totalTokens,
    modelContextLimit: input.modelContextLimit,
    tpmLimit: input.tpmLimit,
  })
  return { breakdown, fit }
}

/** Automatic context-overflow recovery: compacts earlier turns into a structured handoff summary
 * while preserving the latest user message intact and resetting the provider session ID so the
 * smaller target model can continue immediately without losing intent. */
export function recoverTaskContextOverflow(
  s: Services,
  taskId: string,
  options?: { keepRecentMessages?: number; targetModelLabel?: string },
): {
  ok: boolean
  taskId: string
  compactedCount: number
  preservedCount: number
  summaryPreview: string
  compactionId?: string
} {
  const task = s.store.task(taskId)
  if (!task) throw new HttpError(404, 'Thread not found.')
  if (task.status === 'running') {
    throw new HttpError(409, 'Cannot recover context overflow while the thread is running.')
  }
  const keepRecent = Math.max(2, Math.min(options?.keepRecentMessages ?? 4, 12))
  if (task.messages.length <= keepRecent) {
    return {
      ok: true,
      taskId,
      compactedCount: 0,
      preservedCount: task.messages.length,
      summaryPreview: 'Thread is already compact.',
    }
  }

  const earlier = task.messages.slice(0, task.messages.length - keepRecent)
  const recent = task.messages.slice(task.messages.length - keepRecent)
  const highlights = earlier
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .slice(-8)
    .map((m) => `- ${m.role}: ${m.text.replace(/\s+/g, ' ').trim().slice(0, 180)}`)
    .join('\n')

  const now = new Date().toISOString()
  const summaryText = [
    `[Context overflow recovery${options?.targetModelLabel ? ` for ${options.targetModelLabel}` : ''} · compacted ${earlier.length} earlier messages]`,
    highlights || 'Earlier turns summarized to fit the target model context window.',
  ].join('\n')

  const anchorId = earlier[earlier.length - 1]?.id ?? randomUUID()
  const snapshot = s.dailyErgonomics.saveSelectiveCompactionSnapshot({
    taskId,
    direction: 'up_to_here',
    anchorMessageId: anchorId,
    originalMessages: earlier,
    summaryText,
  })

  s.store.updateTaskHistory(taskId, (current) => ({
    ...current,
    sessionId: undefined,
    updatedAt: now,
    messages: [
      {
        id: `compact:${snapshot.compactionId}`,
        role: 'assistant' as const,
        text: summaryText,
        createdAt: now,
      },
      ...recent,
    ],
  }))

  s.activity.add('task', taskId, 'Recovered thread from context overflow', {
    compactedCount: earlier.length,
    preservedCount: recent.length,
    compactionId: snapshot.compactionId,
  })

  return {
    ok: true,
    taskId,
    compactedCount: earlier.length,
    preservedCount: recent.length,
    summaryPreview: summaryText.slice(0, 400),
    compactionId: snapshot.compactionId,
  }
}
