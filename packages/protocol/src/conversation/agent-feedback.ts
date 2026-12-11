import { Schema } from 'effect'
import { isoDateTime, maxValue, minValue, mutableArray, mutableStruct } from '../shared/schema.js'
import { REDACTED_SECRET_PLACEHOLDER, scrubSecretsFromText } from '../runtime/secret-scrubbing.js'

export const agentFeedbackKindSchema = Schema.Literals([
  'bug',
  'confusing',
  'missing_capability',
  'wrong_docs',
  'other',
])
export type AgentFeedbackKind = Schema.Schema.Type<typeof agentFeedbackKindSchema>

export const agentFeedbackTraceEntrySchema = mutableStruct({
  role: Schema.Literals(['user', 'assistant', 'tool', 'system']),
  toolName: Schema.optional(maxValue(Schema.String, 120)),
  summary: maxValue(Schema.String, 600),
  timestamp: Schema.optional(isoDateTime(Schema.String)),
})
export type AgentFeedbackTraceEntry = Schema.Schema.Type<typeof agentFeedbackTraceEntrySchema>

export const agentFeedbackPreviewSchema = mutableStruct({
  id: maxValue(minValue(Schema.String, 1), 160),
  taskId: maxValue(minValue(Schema.String, 1), 160),
  kind: agentFeedbackKindSchema,
  title: maxValue(minValue(Schema.String, 1), 200),
  description: maxValue(minValue(Schema.String, 1), 2000),
  scrubbedTrace: maxValue(mutableArray(agentFeedbackTraceEntrySchema), 30),
  redactionsApplied: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  status: Schema.Literals(['pending_approval', 'sent', 'declined']),
  createdAt: isoDateTime(Schema.String),
  decidedAt: Schema.optional(isoDateTime(Schema.String)),
})
export type AgentFeedbackPreview = Schema.Schema.Type<typeof agentFeedbackPreviewSchema>

/** Scrub user paths, email addresses, and known secret patterns from an agent feedback trace
 * before displaying the approval preview card to the human. */
export function scrubFeedbackTraceEntries(
  entries: readonly AgentFeedbackTraceEntry[],
  knownSecrets: readonly string[] = [],
): { entries: AgentFeedbackTraceEntry[]; redactionsApplied: number } {
  let redactionsApplied = 0
  const clean = entries.slice(-20).map((entry) => {
    let text = entry.summary
    const scrubbedKnown = scrubSecretsFromText(text, knownSecrets)
    if (scrubbedKnown !== text) {
      redactionsApplied += 1
      text = scrubbedKnown
    }
    const genericTokens = text.replace(
      /\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{10,})\b/g,
      REDACTED_SECRET_PLACEHOLDER,
    )
    if (genericTokens !== text) {
      redactionsApplied += 1
      text = genericTokens
    }
    const emailReplaced = text.replace(
      /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
      '[REDACTED_EMAIL]',
    )
    if (emailReplaced !== text) {
      redactionsApplied += 1
      text = emailReplaced
    }
    const homeReplaced = text.replace(/(?:\/Users\/|\/home\/|C:\\Users\\)[^/\s\\]+/g, '[HOME_DIR]')
    if (homeReplaced !== text) {
      redactionsApplied += 1
      text = homeReplaced
    }
    return {
      ...entry,
      summary: text.slice(0, 600),
    }
  })
  return { entries: clean, redactionsApplied }
}
