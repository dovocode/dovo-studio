import { Schema } from 'effect'
import { isoDateTime, maxValue, minValue, mutableStruct } from '../../shared/schema.js'

export const clearSessionRequestSchema = mutableStruct({
  taskId: maxValue(minValue(Schema.String, 1), 160),
  reason: Schema.optional(maxValue(Schema.String, 280)),
})
export type ClearSessionRequest = Schema.Schema.Type<typeof clearSessionRequestSchema>

export const clearSessionResponseSchema = mutableStruct({
  ok: Schema.Boolean,
  taskId: Schema.String,
  previousSessionId: Schema.optional(Schema.String),
  clearedAt: isoDateTime(Schema.String),
  keptMessageCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
})
export type ClearSessionResponse = Schema.Schema.Type<typeof clearSessionResponseSchema>

export interface ParsedClearCommand {
  matched: boolean
  followUpPrompt?: string
}

/** Detect an in-place `/clear` command (optionally followed by an immediate prompt on the new session). */
export function parseClearSessionCommand(input: string): ParsedClearCommand {
  const trimmed = input.trim()
  if (trimmed === '/clear' || trimmed === '/reset-session') {
    return { matched: true }
  }
  const match = /^\/(?:clear|reset-session)\s+([\s\S]+)$/i.exec(trimmed)
  if (!match) return { matched: false }
  const followUpPrompt = match[1]?.trim()
  return {
    matched: true,
    followUpPrompt: followUpPrompt || undefined,
  }
}
