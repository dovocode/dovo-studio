import { botSuggestToolInputSchema, decode } from '@dovo/protocol'
import type { Services } from '../services.js'
import { HttpError } from '../errors.js'

/** Emit a deduplicated Look Around suggestion from a Bot coordinator or read-only Look Around worker. */
export function runBotSuggestTool(s: Services, taskId: string, raw: unknown) {
  const input =
    raw && typeof raw === 'object' && 'command' in raw
      ? decode(botSuggestToolInputSchema, (raw as { command: unknown }).command)
      : decode(botSuggestToolInputSchema, raw)
  const task = s.store.taskSummary(taskId)
  const botId = task.bot ? task.id : task.botJob?.botId
  if (!botId || task.replica || task.archivedAt) {
    throw new HttpError(403, 'Only a Bot or its Look Around worker can emit suggestions.')
  }
  const result = s.botSuggestions.propose(botId, input)
  if (!result.deduplicated && result.suggestion) {
    s.activity.add('task', botId, `Look around suggestion: ${result.suggestion.title}`)
    s.store.bumpRevision()
  }
  return result
}
