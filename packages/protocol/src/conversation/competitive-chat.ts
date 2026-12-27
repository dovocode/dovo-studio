import { Schema } from 'effect'
import { maxValue, minValue, mutableArray, mutableStruct, isoDateTime } from '../shared/schema.js'

// ---------------------------------------------------------------------------
// #2 Background staged uploads & send-while-uploading
// ---------------------------------------------------------------------------

export const stagedAttachmentStateSchema = Schema.Literals([
  'uploading',
  'ready',
  'failed',
  'consumed',
])
export type StagedAttachmentState = Schema.Schema.Type<typeof stagedAttachmentStateSchema>

export const stagedAttachmentSchema = mutableStruct({
  id: maxValue(minValue(Schema.String, 1), 160),
  clientAttachmentId: maxValue(minValue(Schema.String, 1), 160),
  draftId: maxValue(minValue(Schema.String, 1), 160),
  taskId: Schema.optional(maxValue(minValue(Schema.String, 1), 160)),
  name: maxValue(minValue(Schema.String, 1), 512),
  mimeType: maxValue(minValue(Schema.String, 1), 160),
  sizeBytes: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  isDirectory: Schema.optional(Schema.Boolean),
  state: stagedAttachmentStateSchema,
  error: Schema.optional(maxValue(Schema.String, 1000)),
  createdAt: isoDateTime(Schema.String),
  updatedAt: isoDateTime(Schema.String),
})
export type StagedAttachment = Schema.Schema.Type<typeof stagedAttachmentSchema>

export function canDispatchWithStagedAttachments(attachments: readonly StagedAttachment[]): {
  ready: boolean
  pendingIds: string[]
  failedIds: string[]
} {
  const pendingIds: string[] = []
  const failedIds: string[] = []
  for (const att of attachments) {
    if (att.state === 'uploading') pendingIds.push(att.clientAttachmentId)
    else if (att.state === 'failed') failedIds.push(att.clientAttachmentId)
  }
  return {
    ready: pendingIds.length === 0 && failedIds.length === 0,
    pendingIds,
    failedIds,
  }
}

// ---------------------------------------------------------------------------
// #4 Editable / checked tool approval arguments
// ---------------------------------------------------------------------------

export const editableApprovalFieldSchema = mutableStruct({
  key: maxValue(minValue(Schema.String, 1), 120),
  label: maxValue(minValue(Schema.String, 1), 160),
  kind: Schema.Literals(['string', 'boolean', 'number', 'choice']),
  value: Schema.Union([Schema.String, Schema.Boolean, Schema.Number]),
  choices: Schema.optional(mutableArray(maxValue(Schema.String, 200))),
  sensitive: Schema.optional(Schema.Boolean),
})
export type EditableApprovalField = Schema.Schema.Type<typeof editableApprovalFieldSchema>

export const editableApprovalReplySchema = mutableStruct({
  approvalId: maxValue(minValue(Schema.String, 1), 160),
  decision: Schema.Literals(['approve', 'session', 'always', 'deny']),
  editedArgs: Schema.optional(
    Schema.Record(Schema.String, Schema.Union([Schema.String, Schema.Boolean, Schema.Number])),
  ),
  applyDecision: Schema.optional(Schema.Boolean),
})
export type EditableApprovalReply = Schema.Schema.Type<typeof editableApprovalReplySchema>

export function applyEditedApprovalArgs(
  original: Record<string, unknown>,
  allowedKeys: readonly string[],
  edits: Record<string, string | boolean | number> | undefined,
): { merged: Record<string, unknown>; changedKeys: string[] } {
  if (!edits || Object.keys(edits).length === 0) {
    return { merged: { ...original }, changedKeys: [] }
  }
  const allow = new Set(allowedKeys)
  const merged: Record<string, unknown> = { ...original }
  const changedKeys: string[] = []
  for (const [key, nextValue] of Object.entries(edits)) {
    if (!allow.has(key)) continue
    if (merged[key] !== nextValue) {
      merged[key] = nextValue
      changedKeys.push(key)
    }
  }
  return { merged, changedKeys }
}

// ---------------------------------------------------------------------------
// #5 Queued /compact [focus] & #6 Selective Rewind Compaction
// ---------------------------------------------------------------------------

export function parseQueuedCompactCommand(input: string): {
  isCompact: boolean
  focus?: string
} {
  const trimmed = input.trim()
  if (trimmed === '/compact') return { isCompact: true }
  if (trimmed.startsWith('/compact ')) {
    const focus = trimmed.slice('/compact '.length).trim()
    return { isCompact: true, ...(focus ? { focus } : {}) }
  }
  return { isCompact: false }
}

export const selectiveCompactionDirectionSchema = Schema.Literals(['up_to_here', 'from_here'])
export type SelectiveCompactionDirection = Schema.Schema.Type<
  typeof selectiveCompactionDirectionSchema
>

export const selectiveCompactionRequestSchema = mutableStruct({
  taskId: maxValue(minValue(Schema.String, 1), 160),
  anchorMessageId: maxValue(minValue(Schema.String, 1), 160),
  direction: selectiveCompactionDirectionSchema,
  instructions: Schema.optional(maxValue(Schema.String, 2000)),
  stopBackgroundProcesses: Schema.optional(Schema.Boolean),
})
export type SelectiveCompactionRequest = Schema.Schema.Type<typeof selectiveCompactionRequestSchema>

export const selectiveCompactionRecordSchema = mutableStruct({
  id: maxValue(minValue(Schema.String, 1), 160),
  taskId: maxValue(minValue(Schema.String, 1), 160),
  anchorMessageId: maxValue(minValue(Schema.String, 1), 160),
  direction: selectiveCompactionDirectionSchema,
  replacedMessageIds: mutableArray(Schema.String),
  summaryText: maxValue(Schema.String, 16_000),
  instructions: Schema.optional(maxValue(Schema.String, 2000)),
  restored: Schema.Boolean,
  createdAt: isoDateTime(Schema.String),
})
export type SelectiveCompactionRecord = Schema.Schema.Type<typeof selectiveCompactionRecordSchema>

export function planSelectiveCompaction(
  messageIds: readonly string[],
  anchorMessageId: string,
  direction: SelectiveCompactionDirection,
): { replacedIds: string[]; keptIds: string[] } | undefined {
  const index = messageIds.indexOf(anchorMessageId)
  if (index < 0) return undefined
  if (direction === 'up_to_here') {
    return {
      replacedIds: messageIds.slice(0, index + 1),
      keptIds: messageIds.slice(index + 1),
    }
  }
  return {
    keptIds: messageIds.slice(0, index),
    replacedIds: messageIds.slice(index),
  }
}

// ---------------------------------------------------------------------------
// #7/#8/#9/#10/#11/#12/#15 Voice send, rich questions, @plugin, model reasons, approval timeout
// ---------------------------------------------------------------------------

export const richQuestionChoiceSchema = mutableStruct({
  id: maxValue(minValue(Schema.String, 1), 120),
  label: maxValue(minValue(Schema.String, 1), 240),
  description: Schema.optional(maxValue(Schema.String, 1000)),
  recommended: Schema.optional(Schema.Boolean),
})
export type RichQuestionChoice = Schema.Schema.Type<typeof richQuestionChoiceSchema>

export const richQuestionMetaSchema = mutableStruct({
  questionId: maxValue(minValue(Schema.String, 1), 160),
  context: Schema.optional(maxValue(Schema.String, 2000)),
  voiceLanguage: Schema.optional(maxValue(Schema.String, 32)),
  choices: Schema.optional(mutableArray(richQuestionChoiceSchema)),
})
export type RichQuestionMeta = Schema.Schema.Type<typeof richQuestionMetaSchema>

const STANDALONE_VOICE_SEND_PHRASES = new Set([
  'send',
  'send it',
  'send message',
  'send now',
  'submit',
])

/** #9: Only triggers when the spoken phrase is standalone, avoiding accidental mid-sentence sends. */
export function isStandaloneVoiceSendCommand(transcript: string): boolean {
  const normalized = transcript
    .trim()
    .toLowerCase()
    .replace(/[.!?]+$/g, '')
    .trim()
  return STANDALONE_VOICE_SEND_PHRASES.has(normalized)
}

/** #10: Extract `@plugin:<name>` or `@<installedPlugin>` mentions from composer text. */
export function extractPluginMentions(
  text: string,
  installedPluginNames: readonly string[],
): string[] {
  const installed = new Map(installedPluginNames.map((n) => [n.toLowerCase(), n]))
  const found = new Set<string>()
  const pattern = /(?:^|[\s(])@(?:plugin:)?([A-Za-z0-9][A-Za-z0-9._-]{0,63})\b/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(text)) !== null) {
    const raw = match[1]!
    const exact = installed.get(raw.toLowerCase())
    if (exact) found.add(exact)
  }
  return [...found]
}

export const modelAvailabilityReasonSchema = mutableStruct({
  modelId: maxValue(minValue(Schema.String, 1), 160),
  provider: maxValue(minValue(Schema.String, 1), 64),
  available: Schema.Boolean,
  reason: Schema.optional(maxValue(Schema.String, 400)),
  activeAccountLabel: Schema.optional(maxValue(Schema.String, 160)),
  activeAccountId: Schema.optional(maxValue(Schema.String, 160)),
  canMakeDefault: Schema.optional(Schema.Boolean),
  needsReconnect: Schema.optional(Schema.Boolean),
})
export type ModelAvailabilityReason = Schema.Schema.Type<typeof modelAvailabilityReasonSchema>

export const smartApprovalTimeoutConfigSchema = mutableStruct({
  enabled: Schema.Boolean,
  timeoutSeconds: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3600 })),
  maxConsecutiveTimeouts: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 20 })),
})
export type SmartApprovalTimeoutConfig = Schema.Schema.Type<typeof smartApprovalTimeoutConfigSchema>

export function evaluateSmartApprovalTimeout(input: {
  config: SmartApprovalTimeoutConfig
  elapsedSeconds: number
  consecutiveTimeouts: number
}): { action: 'wait' | 'auto_deny'; reason?: string; nextConsecutiveTimeouts: number } {
  if (!input.config.enabled || input.config.timeoutSeconds <= 0) {
    return { action: 'wait', nextConsecutiveTimeouts: input.consecutiveTimeouts }
  }
  if (input.consecutiveTimeouts >= input.config.maxConsecutiveTimeouts) {
    return {
      action: 'auto_deny',
      reason: `Auto-denied immediately after ${input.consecutiveTimeouts} consecutive unanswered approvals until you respond.`,
      nextConsecutiveTimeouts: input.consecutiveTimeouts,
    }
  }
  if (input.elapsedSeconds >= input.config.timeoutSeconds) {
    return {
      action: 'auto_deny',
      reason: `Approval timed out after ${input.config.timeoutSeconds}s with no response.`,
      nextConsecutiveTimeouts: input.consecutiveTimeouts + 1,
    }
  }
  return { action: 'wait', nextConsecutiveTimeouts: input.consecutiveTimeouts }
}

// ---------------------------------------------------------------------------
// #51 Telemetry & cache accounting polish (burst-smoothed tok/s + final-chunk cache reads)
// ---------------------------------------------------------------------------

export class TokenRateSmoother {
  private readonly windowMs: number
  private readonly samples: Array<{ atMs: number; tokens: number }> = []
  private emaRate = 0

  constructor(windowMs = 2000) {
    this.windowMs = Math.max(250, windowMs)
  }

  record(tokens: number, nowMs: number): number {
    if (tokens > 0) this.samples.push({ atMs: nowMs, tokens })
    const cutoff = nowMs - this.windowMs
    while (this.samples.length > 0 && this.samples[0]!.atMs < cutoff) {
      this.samples.shift()
    }
    if (this.samples.length === 0) return this.emaRate
    const totalTokens = this.samples.reduce((sum, s) => sum + s.tokens, 0)
    const spanMs = Math.max(250, nowMs - this.samples[0]!.atMs)
    const instant = (totalTokens / spanMs) * 1000
    this.emaRate = this.emaRate === 0 ? instant : this.emaRate * 0.65 + instant * 0.35
    return Math.round(this.emaRate * 10) / 10
  }

  reset(): void {
    this.samples.length = 0
    this.emaRate = 0
  }
}

export interface StreamUsageTotals {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  preserveCacheOnFinalStep?: boolean
}

export function mergeStreamUsageWithFinalCacheRead(
  current: StreamUsageTotals,
  finalChunk: Partial<StreamUsageTotals>,
): StreamUsageTotals {
  return {
    inputTokens: Math.max(current.inputTokens, finalChunk.inputTokens ?? 0),
    outputTokens: Math.max(current.outputTokens, finalChunk.outputTokens ?? 0),
    cacheReadTokens: Math.max(current.cacheReadTokens, finalChunk.cacheReadTokens ?? 0),
    cacheWriteTokens: Math.max(current.cacheWriteTokens, finalChunk.cacheWriteTokens ?? 0),
    ...(current.preserveCacheOnFinalStep || finalChunk.preserveCacheOnFinalStep
      ? { preserveCacheOnFinalStep: true }
      : {}),
  }
}
