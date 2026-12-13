import { Schema } from 'effect'
import {
  isoDateTime,
  maxValue,
  minValue,
  mutableArray,
  mutableStruct,
  uuidSchema,
} from '../shared/schema.js'

export const localConnectorKindSchema = Schema.Literals([
  'slack-socket',
  'google-direct',
  'github-poll',
  'linear-poll',
  'signed-webhook',
  'mcp-event',
  'whatsapp-local',
  'signal-local',
  'telegram-local',
])
export type LocalConnectorKind = Schema.Schema.Type<typeof localConnectorKindSchema>

export const externalExecutionModeSchema = Schema.Literals([
  'review-first',
  'auto-readonly',
  'auto-bot-ceiling',
])
export type ExternalExecutionMode = Schema.Schema.Type<typeof externalExecutionModeSchema>

export const allowedExternalSenderSchema = mutableStruct({
  connector: localConnectorKindSchema,
  externalUserId: maxValue(minValue(Schema.String, 1), 200),
  displayName: maxValue(minValue(Schema.String, 1), 160),
  executionMode: externalExecutionModeSchema,
  addedAt: isoDateTime(Schema.String),
})
export type AllowedExternalSender = Schema.Schema.Type<typeof allowedExternalSenderSchema>

export const botExternalTrustPolicySchema = mutableStruct({
  mode: Schema.Literals(['owner-only', 'allowlist']),
  allowedSenders: maxValue(mutableArray(allowedExternalSenderSchema), 200),
})
export type BotExternalTrustPolicy = Schema.Schema.Type<typeof botExternalTrustPolicySchema>

export const defaultBotExternalTrustPolicy = (): BotExternalTrustPolicy => ({
  mode: 'owner-only',
  allowedSenders: [],
})

export const botAccessRequestSchema = mutableStruct({
  id: uuidSchema,
  botId: maxValue(minValue(Schema.String, 1), 200),
  connector: localConnectorKindSchema,
  externalUserId: maxValue(minValue(Schema.String, 1), 200),
  senderName: maxValue(minValue(Schema.String, 1), 160),
  preview: maxValue(Schema.String, 280),
  status: Schema.Literals(['pending', 'allowed', 'denied']),
  decision: Schema.optional(Schema.Literals(['allow-once', 'allow-sender', 'deny'])),
  revision: uuidSchema,
  createdAt: isoDateTime(Schema.String),
})
export type BotAccessRequest = Schema.Schema.Type<typeof botAccessRequestSchema>

export type ExternalTrustDecision =
  | { allowed: true; executionMode: ExternalExecutionMode; isOwner: boolean }
  | { allowed: false; queueAccessRequest: boolean; reason: string }

/** Fail-closed external trigger gate ("Who can ask").
 * Non-allowlisted senders never invoke the model; they queue at most 1 pending Access Request.
 * Mirrors `ExternalTrustGate.evaluateSender` in Lean 4. */
export function evaluateExternalTriggerTrust(input: {
  policy: BotExternalTrustPolicy
  connector: LocalConnectorKind
  externalUserId: string
  isOwner: boolean
  hasExistingPendingRequest: boolean
}): ExternalTrustDecision {
  if (input.isOwner) {
    return { allowed: true, executionMode: 'auto-bot-ceiling', isOwner: true }
  }
  if (input.policy.mode === 'owner-only') {
    return {
      allowed: false,
      queueAccessRequest: !input.hasExistingPendingRequest,
      reason: 'Bot external triggers are owner-only.',
    }
  }
  const match = input.policy.allowedSenders.find(
    (s) => s.connector === input.connector && s.externalUserId === input.externalUserId,
  )
  if (!match) {
    return {
      allowed: false,
      queueAccessRequest: !input.hasExistingPendingRequest,
      reason: 'Sender is not in this Bot’s allowlist.',
    }
  }
  // A Gmail From header can identify a review queue, but cannot authorize a worker.
  const mailHeader =
    input.connector === 'google-direct' && input.externalUserId.startsWith('gmail:')
  return {
    allowed: true,
    executionMode: mailHeader ? 'review-first' : match.executionMode,
    isOwner: false,
  }
}

/** Standardized attribution footer for external drafts/comments triggered by non-owner senders. */
export function formatExternalAttribution(
  senderDisplayName: string,
  botName: string,
  dovoDeepLink?: string,
): string {
  const base = `asked by ${senderDisplayName.trim()} via ${botName.trim()}`
  return dovoDeepLink ? `${base} · ${dovoDeepLink}` : base
}

/** Explicit split of what Dovo enforces in code vs. what is model guidance (shown in Settings & docs). */
export const BOT_SECURITY_BOUNDARIES = {
  enforcedByRuntime: [
    'Pairing codes and paired device tokens are required; zero mandatory cloud account or relay.',
    'Literal MCP and connector secrets stay on the host computer and never enter snapshots, logs, or audits.',
    'Look Around mode enforces a hard read-only command/tool allowlist and rejects shell metacharacters.',
    'Bot Import refuses private keys, .env files, keychains, credential JSONs, and SQLite auth DBs.',
    'External triggers fail closed: invalid webhook HMAC/replay rejected; unknown senders queue an Access Request instead of invoking the model.',
    'Private Bot memory tools are scoped strictly to the owning Bot coordinator; child workers and other Bots cannot read them.',
    'Unattended spend limits, Pause state, narrowest-access ceilings, and 5x identical failed-tool loop stops are enforced by the runtime.',
  ],
  guidanceToModel: [
    'Report first before proposing or taking mutating actions.',
    'Prefer delegating substantial work to child workers so chat stays responsive.',
    'Draft replies instead of sending directly (when a write-capable tool is explicitly enabled by the user).',
    'Preserve the owner’s language and exact technical terms when writing memory notes.',
  ],
} as const
