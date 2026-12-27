import { Schema } from 'effect'
import { maxValue, mutableArray, mutableStruct } from '../shared/schema.js'

export const contextCategoryIdSchema = Schema.Literals([
  'system',
  'mcpToolSchemas',
  'files',
  'history',
  'other',
])
export type ContextCategoryId = Schema.Schema.Type<typeof contextCategoryIdSchema>

export const contextCategorySliceSchema = mutableStruct({
  id: contextCategoryIdSchema,
  label: maxValue(Schema.String, 80),
  tokens: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  percent: Schema.Number.check(Schema.isFinite()),
})
export type ContextCategorySlice = Schema.Schema.Type<typeof contextCategorySliceSchema>

export const contextCategoryBreakdownSchema = mutableStruct({
  totalTokens: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  contextLimit: Schema.optional(Schema.Int.check(Schema.isGreaterThan(0))),
  utilizationPercent: Schema.optional(Schema.Number.check(Schema.isFinite())),
  categories: mutableArray(contextCategorySliceSchema),
  savedTranscriptBytes: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  nextHandoverBytes: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  activeSessionTokens: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  activeCompactionCount: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  compactionNote: Schema.optional(maxValue(Schema.String, 280)),
})
export type ContextCategoryBreakdown = Schema.Schema.Type<typeof contextCategoryBreakdownSchema>

export const modelFitCheckSchema = mutableStruct({
  fits: Schema.Boolean,
  totalTokens: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  contextLimit: Schema.Int.check(Schema.isGreaterThan(0)),
  tpmLimit: Schema.optional(Schema.Int.check(Schema.isGreaterThan(0))),
  overflowTokens: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  recommendation: Schema.Literals(['ok', 'compact-recommended', 'overflow-recovery-required']),
  reason: maxValue(Schema.String, 280),
})
export type ModelFitCheck = Schema.Schema.Type<typeof modelFitCheckSchema>

/** Rough token heuristic (~4 chars/token) used when exact provider counts are not yet reported. */
export function estimateTokensFromText(text: string): number {
  if (!text) return 0
  return Math.max(1, Math.ceil(text.length / 4))
}

export function buildContextBreakdown(input: {
  systemTokens: number
  mcpToolSchemaTokens: number
  fileTokens: number
  historyTokens: number
  otherTokens?: number
  contextLimit?: number
  savedTranscriptBytes?: number
  nextHandoverBytes?: number
  activeSessionTokens?: number
  activeCompactionCount?: number
  compactionNote?: string
}): ContextCategoryBreakdown {
  const counts: Record<ContextCategoryId, number> = {
    system: Math.max(0, Math.round(input.systemTokens)),
    mcpToolSchemas: Math.max(0, Math.round(input.mcpToolSchemaTokens)),
    files: Math.max(0, Math.round(input.fileTokens)),
    history: Math.max(0, Math.round(input.historyTokens)),
    other: Math.max(0, Math.round(input.otherTokens ?? 0)),
  }
  const totalTokens =
    counts.system + counts.mcpToolSchemas + counts.files + counts.history + counts.other
  const denom = Math.max(1, input.contextLimit ?? totalTokens)

  const labels: Record<ContextCategoryId, string> = {
    system: 'System & instructions',
    mcpToolSchemas: 'MCP tool schemas',
    files: 'Files & attachments',
    history: 'Conversation history',
    other: 'Other',
  }

  const categories: ContextCategorySlice[] = (
    ['system', 'mcpToolSchemas', 'files', 'history', 'other'] as const
  )
    .filter((id) => id !== 'other' || counts.other > 0)
    .map((id) => ({
      id,
      label: labels[id],
      tokens: counts[id],
      percent: Math.round((counts[id] / denom) * 1000) / 10,
    }))

  return {
    totalTokens,
    contextLimit: input.contextLimit,
    utilizationPercent: input.contextLimit
      ? Math.round((totalTokens / input.contextLimit) * 1000) / 10
      : undefined,
    categories,
    ...(input.savedTranscriptBytes !== undefined
      ? { savedTranscriptBytes: Math.max(0, Math.round(input.savedTranscriptBytes)) }
      : {}),
    ...(input.nextHandoverBytes !== undefined
      ? { nextHandoverBytes: Math.max(0, Math.round(input.nextHandoverBytes)) }
      : {}),
    ...(input.activeSessionTokens !== undefined
      ? { activeSessionTokens: Math.max(0, Math.round(input.activeSessionTokens)) }
      : {}),
    ...(input.activeCompactionCount !== undefined
      ? { activeCompactionCount: Math.max(0, Math.round(input.activeCompactionCount)) }
      : {}),
    ...(input.compactionNote ? { compactionNote: input.compactionNote.slice(0, 280) } : {}),
  }
}

/** Pre-check whether the current thread context fits a target model's context window & TPM budget. */
export function checkModelFit(input: {
  totalTokens: number
  modelContextLimit: number
  tpmLimit?: number
  safetyReserveRatio?: number
}): ModelFitCheck {
  const totalTokens = Math.max(0, Math.round(input.totalTokens))
  const contextLimit = Math.max(1, Math.round(input.modelContextLimit))
  const reserveRatio = input.safetyReserveRatio ?? 0.1
  const safeLimit = Math.max(1, Math.floor(contextLimit * (1 - reserveRatio)))
  const tpmLimit = input.tpmLimit ? Math.max(1, Math.round(input.tpmLimit)) : undefined

  if (totalTokens > contextLimit) {
    const overflow = totalTokens - contextLimit
    return {
      fits: false,
      totalTokens,
      contextLimit,
      tpmLimit,
      overflowTokens: overflow,
      recommendation: 'overflow-recovery-required',
      reason: `Context (${totalTokens.toLocaleString()} tokens) exceeds the target model limit (${contextLimit.toLocaleString()} tokens) by ${overflow.toLocaleString()} tokens.`,
    }
  }
  if (tpmLimit && totalTokens > tpmLimit) {
    const overflow = totalTokens - tpmLimit
    return {
      fits: false,
      totalTokens,
      contextLimit,
      tpmLimit,
      overflowTokens: overflow,
      recommendation: 'overflow-recovery-required',
      reason: `Single turn (${totalTokens.toLocaleString()} tokens) exceeds the provider tokens-per-minute limit (${tpmLimit.toLocaleString()}).`,
    }
  }
  if (totalTokens > safeLimit) {
    return {
      fits: true,
      totalTokens,
      contextLimit,
      tpmLimit,
      overflowTokens: 0,
      recommendation: 'compact-recommended',
      reason: `Context uses ${Math.round((totalTokens / contextLimit) * 100)}% of the model window; compacting earlier turns is recommended.`,
    }
  }
  return {
    fits: true,
    totalTokens,
    contextLimit,
    tpmLimit,
    overflowTokens: 0,
    recommendation: 'ok',
    reason: 'Context fits comfortably within the target model limits.',
  }
}
