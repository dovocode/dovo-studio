import { Schema } from 'effect'
import { mutableArray, mutableStruct } from '../shared/schema.js'

/** #4: Verified elicitation requester badge (anti-spoofing for ask_question / MCP / ACP forms). */
export const verifiedElicitationRequesterSchema = mutableStruct({
  verified: Schema.Boolean,
  displayName: Schema.String,
  sourceKind: Schema.Literals(['mcp-server', 'extension', 'acp-server', 'builtin', 'unknown']),
  serverId: Schema.optional(Schema.String),
})
export type VerifiedElicitationRequester = Schema.Schema.Type<
  typeof verifiedElicitationRequesterSchema
>

export function resolveElicitationRequester(input: {
  boundExtensionName?: string
  boundMcpServerName?: string
  boundMcpServerId?: string
  isBuiltin?: boolean
  requesterSuppliedName?: string
}): VerifiedElicitationRequester {
  if (input.boundMcpServerName?.trim()) {
    return {
      verified: true,
      displayName: input.boundMcpServerName.trim(),
      sourceKind: 'mcp-server',
      ...(input.boundMcpServerId ? { serverId: input.boundMcpServerId } : {}),
    }
  }
  if (input.boundExtensionName?.trim()) {
    return {
      verified: true,
      displayName: input.boundExtensionName.trim(),
      sourceKind: 'extension',
    }
  }
  if (input.isBuiltin) {
    return {
      verified: true,
      displayName: 'Dovo Studio',
      sourceKind: 'builtin',
    }
  }
  // Never trust requesterSuppliedName when runtime cannot verify the active tool binding.
  return {
    verified: false,
    displayName: 'Unknown ACP server',
    sourceKind: 'unknown',
  }
}

/** #22: Explicit prompt-card cancellation reasons. */
export const promptCancelReasonSchema = Schema.Literals([
  'stopped-by-user',
  'agent-exited',
  'superseded',
  'expired',
])
export type PromptCancelReason = Schema.Schema.Type<typeof promptCancelReasonSchema>

export function promptCancelReasonLabel(reason: PromptCancelReason): string {
  switch (reason) {
    case 'stopped-by-user':
      return 'Stopped by user'
    case 'agent-exited':
      return 'Agent exited before response'
    case 'superseded':
      return 'Superseded by a newer turn'
    case 'expired':
      return 'Prompt expired'
  }
}

/** #10: In-chat plugin / MCP discovery and one-click connect card. */
export const pluginReadinessStatusSchema = Schema.Literals([
  'ready',
  'needs_connection',
  'disabled',
  'not_installed',
])
export type PluginReadinessStatus = Schema.Schema.Type<typeof pluginReadinessStatusSchema>

export const pluginCatalogEntrySchema = mutableStruct({
  id: Schema.String,
  name: Schema.String,
  description: Schema.String,
  kind: Schema.Literals(['mcp', 'extension', 'skill']),
  status: pluginReadinessStatusSchema,
  marketplace: Schema.optional(Schema.String),
  connector: Schema.optional(Schema.NullOr(Schema.String)),
})
export type PluginCatalogEntry = Schema.Schema.Type<typeof pluginCatalogEntrySchema>

export const pluginConnectRequestSchema = mutableStruct({
  pluginId: Schema.String,
  pluginName: Schema.String,
  reason: Schema.Literals(['needs_connection', 'disabled', 'not_installed']),
  marketplace: Schema.optional(Schema.String),
  connector: Schema.optional(Schema.NullOr(Schema.String)),
  ctaLabel: Schema.String,
  autoResumeTurn: Schema.Boolean,
})
export type PluginConnectRequest = Schema.Schema.Type<typeof pluginConnectRequestSchema>

export function buildPluginConnectRequest(entry: PluginCatalogEntry): PluginConnectRequest | null {
  if (entry.status === 'ready') return null
  const ctaLabel =
    entry.status === 'not_installed'
      ? entry.connector
        ? `Install and connect ${entry.name}`
        : `Install ${entry.name}`
      : entry.status === 'disabled'
        ? entry.connector
          ? `Enable and connect ${entry.name}`
          : `Enable ${entry.name}`
        : `Connect ${entry.name}`
  return {
    pluginId: entry.id,
    pluginName: entry.name,
    reason: entry.status,
    ...(entry.marketplace ? { marketplace: entry.marketplace } : {}),
    connector: entry.connector ?? null,
    ctaLabel,
    autoResumeTurn: true,
  }
}

/** #12: Inline rate-limit account-switch shimmer divider + daily API-key spend estimator. */
export const accountSwitchNoticeSchema = mutableStruct({
  phase: Schema.Literals(['switching', 'moved', 'skipped-signed-out']),
  agentLabel: Schema.String,
  fromAccountLabel: Schema.optional(Schema.String),
  toAccountLabel: Schema.optional(Schema.String),
  text: Schema.String,
})
export type AccountSwitchNotice = Schema.Schema.Type<typeof accountSwitchNoticeSchema>

export function formatAccountSwitchNotice(input: {
  phase: 'switching' | 'moved' | 'skipped-signed-out'
  agentLabel: string
  fromAccountLabel?: string
  toAccountLabel?: string
}): AccountSwitchNotice {
  if (input.phase === 'switching') {
    return {
      ...input,
      text: `${input.agentLabel} hit its usage limit · switching accounts…`,
    }
  }
  if (input.phase === 'moved') {
    return {
      ...input,
      text: `Moved to ${input.toAccountLabel || 'backup account'}`,
    }
  }
  return {
    ...input,
    text: `Skipped ${input.toAccountLabel || 'account'} (not signed in)`,
  }
}

export const dailyApiSpendSummarySchema = mutableStruct({
  dateIso: Schema.String,
  estimatedUsd: Schema.Number,
  totalTokens: Schema.Number,
  hasKnownPricing: Schema.Boolean,
  chipLabel: Schema.String,
})
export type DailyApiSpendSummary = Schema.Schema.Type<typeof dailyApiSpendSummarySchema>

export function estimateDailyApiSpend(input: {
  dateIso: string
  entries: readonly {
    inputTokens: number
    outputTokens: number
    usdPerMillionInput?: number
    usdPerMillionOutput?: number
  }[]
}): DailyApiSpendSummary {
  let usd = 0
  let totalTokens = 0
  let hasKnownPricing = false
  for (const e of input.entries) {
    const inp = Math.max(0, e.inputTokens)
    const out = Math.max(0, e.outputTokens)
    totalTokens += inp + out
    if (typeof e.usdPerMillionInput === 'number' || typeof e.usdPerMillionOutput === 'number') {
      hasKnownPricing = true
      usd +=
        (inp / 1_000_000) * (e.usdPerMillionInput ?? 0) +
        (out / 1_000_000) * (e.usdPerMillionOutput ?? 0)
    }
  }
  const roundedUsd = Math.round(usd * 100) / 100
  const chipLabel =
    hasKnownPricing && roundedUsd > 0
      ? `~$${roundedUsd.toFixed(2)} today`
      : totalTokens >= 1_000_000
        ? `${(totalTokens / 1_000_000).toFixed(1)}M tok today`
        : totalTokens >= 1000
          ? `${Math.round(totalTokens / 1000)}k tok today`
          : `${totalTokens} tok today`
  return {
    dateIso: input.dateIso,
    estimatedUsd: roundedUsd,
    totalTokens,
    hasKnownPricing,
    chipLabel,
  }
}

/** #14: Per-tool live elapsed duration formatting. */
export function formatToolElapsedMs(
  startedAtMs: number,
  finishedAtMs?: number,
  nowMs = Date.now(),
): string {
  const end = finishedAtMs ?? nowMs
  const ms = Math.max(0, end - startedAtMs)
  if (ms < 1000) return `${ms}ms`
  const seconds = ms / 1000
  if (seconds < 60) return `${seconds.toFixed(seconds < 10 ? 1 : 0)}s`
  const mins = Math.floor(seconds / 60)
  const rem = Math.round(seconds % 60)
  return `${mins}m ${rem}s`
}

/** #20: Guardian recorded-transcript audit + compact turn metadata tool cards. */
export const turnMetadataToolCardSchema = mutableStruct({
  id: Schema.String,
  kind: Schema.Literals(['pages', 'drive', 'sites', 'schedule', 'browser', 'computer', 'mcp']),
  title: Schema.String,
  subtitle: Schema.optional(Schema.String),
  status: Schema.Literals(['ok', 'warning', 'error']),
})
export type TurnMetadataToolCard = Schema.Schema.Type<typeof turnMetadataToolCardSchema>

export const recordedCallAuditSchema = mutableStruct({
  callId: Schema.String,
  toolName: Schema.String,
  verdict: Schema.Literals(['allow', 'review', 'block']),
  reason: Schema.String,
})
export type RecordedCallAudit = Schema.Schema.Type<typeof recordedCallAuditSchema>

export function auditRecordedToolCalls(
  calls: readonly { id: string; toolName: string; argsSummary: string }[],
): RecordedCallAudit[] {
  const dangerous = /\b(rm\s+-rf|drop\s+table|force[- ]push|--hard|curl\s+.*\|\s*sh|sudo\b)/i
  const sensitive = /\b(send_message|stop_agent|publish|delete|revoke|transfer|payment)\b/i
  return calls.map((call) => {
    const combined = `${call.toolName} ${call.argsSummary}`
    if (dangerous.test(combined)) {
      return {
        callId: call.id,
        toolName: call.toolName,
        verdict: 'block',
        reason: 'Recorded call matched destructive shell or git policy.',
      }
    }
    if (sensitive.test(combined)) {
      return {
        callId: call.id,
        toolName: call.toolName,
        verdict: 'review',
        reason: 'Recorded native/external call requires guardian review.',
      }
    }
    return {
      callId: call.id,
      toolName: call.toolName,
      verdict: 'allow',
      reason: 'Within standard read/workspace policy.',
    }
  })
}

/** #21: Binary turn-diff line-count guard + mobile suggested-prompt accept key helper. */
const BINARY_EXTENSIONS = new Set([
  '.pdf',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.icns',
  '.zip',
  '.tar',
  '.gz',
  '.tgz',
  '.dmg',
  '.exe',
  '.dll',
  '.so',
  '.dylib',
  '.woff',
  '.woff2',
  '.ttf',
  '.otf',
  '.mp4',
  '.mov',
  '.mp3',
  '.wav',
  '.sqlite',
  '.db',
  '.wasm',
])

export function shouldCountDiffLines(filePath: string, isBinaryFlag = false): boolean {
  if (isBinaryFlag) return false
  const lower = filePath.trim().toLowerCase()
  const dot = lower.lastIndexOf('.')
  if (dot >= 0 && BINARY_EXTENSIONS.has(lower.slice(dot))) return false
  return true
}

export function shouldAcceptSuggestedPromptOnKey(input: {
  key: string
  draftText: string
  hasSuggestion: boolean
}): boolean {
  if (!input.hasSuggestion) return false
  if (input.key === 'Tab') return true
  if (input.key === ' ' && input.draftText.length === 0) return true
  return false
}

/** #26: Deep-link window reuse + persistent pinned plan-in-chat card. */
export const pinnedChatPlanSchema = mutableStruct({
  planId: Schema.String,
  title: Schema.String,
  summary: Schema.String,
  steps: mutableArray(
    mutableStruct({
      label: Schema.String,
      done: Schema.Boolean,
    }),
  ),
  approvedAt: Schema.optional(Schema.String),
  pinned: Schema.Boolean,
})
export type PinnedChatPlan = Schema.Schema.Type<typeof pinnedChatPlanSchema>
