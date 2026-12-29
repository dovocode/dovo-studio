import {
  ATTENTION_INBOX_LABELS,
  parseVoicePrecedent,
  sortDecisionDeckItems,
  type AttentionInboxItem,
  type DecisionDeckItem,
  type DecisionDeckItemKind,
  type DecisionDeckResolution,
  type PrecedentRule,
} from '@dovo/protocol'

export type VoiceTriageCommand = 'approve' | 'deny' | 'skip' | 'repeat' | 'stop'

export type VoiceTriageIntent = {
  command: VoiceTriageCommand
  precedent?: {
    category: PrecedentRule['category']
    weekday?: number
    rationale: string
  }
}

export type DecisionDeckVoiceCommand =
  | VoiceTriageCommand
  | 'snooze'
  | 'answer'
  | 'takeover'
  | 'pause_all'

export type DecisionDeckVoiceIntent = {
  command: DecisionDeckVoiceCommand
  answerText?: string
  precedent?: VoiceTriageIntent['precedent']
}

const COMMAND_PATTERNS: ReadonlyArray<[VoiceTriageCommand, RegExp]> = [
  ['stop', /\b(stop|cancel|quiet|exit|quit)\b/i],
  ['deny', /\b(deny|reject|decline|block|no)\b/i],
  ['approve', /\b(approve|allow|accept|confirm|yes|go ahead)\b/i],
  ['skip', /\b(skip|next|pass)\b/i],
  ['repeat', /\b(repeat|again|what)\b/i],
]

const DECISION_DECK_KIND_LABELS: Record<DecisionDeckItemKind, string> = {
  approval: 'Approval request',
  question: 'Question',
  bot_takeover: 'Bot takeover request',
  captcha: 'CAPTCHA check',
  merge_conflict: 'Merge conflict',
  promotion: 'Promotion gate',
  budget_pause: 'Budget pause',
  egress_prompt: 'Network egress request',
  lesson_proposal: 'Lesson proposal',
}

const PAUSE_ALL_PATTERN =
  /\b(pause\s+all|stop\s+all\s+agents|panic\s+pause|relock\s+all|emergency\s+stop)\b/i
const TAKEOVER_PATTERN = /\b(take\s*over|open\s+desktop|control\s+screen)\b/i
const SNOOZE_PATTERN = /\b(snooze|remind\s+me\s+later|defer|later)\b/i
const ANSWER_PREFIX_PATTERN =
  /^(?:answer|reply|respond|tell\s+(?:it|them|the\s+agent))\s*[:,]?\s+(.+)$/i

export function parseVoiceTriageCommand(transcript: string): VoiceTriageCommand | null {
  const cleaned = transcript.trim()
  if (!cleaned) return null
  for (const [command, pattern] of COMMAND_PATTERNS) {
    if (pattern.test(cleaned)) return command
  }
  return null
}

/** Parse a Car Mode voice command while preserving any spoken denial rationale as a revocable Precedent. */
export function parseVoiceTriageIntent(transcript: string): VoiceTriageIntent | null {
  const command = parseVoiceTriageCommand(transcript)
  if (!command) return null
  if (command === 'deny') {
    const precedent = parseVoicePrecedent(transcript)
    return precedent ? { command, precedent } : { command }
  }
  return { command }
}

/** Parse a hands-free spoken command for Fleet Decision Deck triage across all threads. */
export function parseDecisionDeckVoiceIntent(transcript: string): DecisionDeckVoiceIntent | null {
  const cleaned = transcript.trim()
  if (!cleaned) return null

  if (PAUSE_ALL_PATTERN.test(cleaned)) {
    return { command: 'pause_all' }
  }

  const answerMatch = cleaned.match(ANSWER_PREFIX_PATTERN)
  if (answerMatch?.[1]) {
    const answerText = answerMatch[1].trim()
    if (answerText) return { command: 'answer', answerText }
  }

  if (TAKEOVER_PATTERN.test(cleaned)) {
    return { command: 'takeover' }
  }

  if (SNOOZE_PATTERN.test(cleaned)) {
    return { command: 'snooze' }
  }

  const base = parseVoiceTriageIntent(cleaned)
  if (!base) return null
  return base.precedent
    ? { command: base.command, precedent: base.precedent }
    : { command: base.command }
}

export function orderDecisionDeckForVoice(items: readonly DecisionDeckItem[]): DecisionDeckItem[] {
  return sortDecisionDeckItems(items)
}

export function formatVoiceTriagePrompt(
  item: AttentionInboxItem,
  index: number,
  total: number,
): string {
  const kindLabel = ATTENTION_INBOX_LABELS[item.kind]
  const actions =
    item.kind === 'approval' && item.requestId
      ? 'Say Approve, Deny, Skip, or Stop.'
      : 'Say Skip, Repeat, or Stop.'
  return `Item ${index + 1} of ${total}: ${kindLabel} on ${item.title}. ${item.summary}. ${actions}`
}

export function formatDecisionDeckVoicePrompt(
  item: DecisionDeckItem,
  index: number,
  total: number,
): string {
  const kindLabel = DECISION_DECK_KIND_LABELS[item.kind]
  const urgencyPrefix = item.urgency === 'critical' ? 'Urgent. ' : ''
  const actions =
    item.kind === 'question'
      ? 'Say Answer followed by your reply, Snooze, Skip, or Stop.'
      : item.kind === 'bot_takeover' || item.kind === 'captcha'
        ? 'Say Takeover, Snooze, Pause all, Skip, or Stop.'
        : 'Say Approve, Deny, Snooze, Skip, or Stop.'
  return `${urgencyPrefix}Decision ${index + 1} of ${total} on ${item.runtimeName}: ${kindLabel} for ${item.title}. ${item.summary}. ${actions}`
}

/** Build an idempotent DecisionDeckResolution from a spoken command, or null for navigation commands. */
export function buildDecisionDeckVoiceResolution(
  item: DecisionDeckItem,
  intent: DecisionDeckVoiceIntent,
  requestId: string,
  resolvedAtIso: string,
  deviceId?: string,
): DecisionDeckResolution | null {
  if (intent.command === 'skip' || intent.command === 'repeat' || intent.command === 'stop') {
    return null
  }
  if (intent.command === 'answer' && !intent.answerText?.trim()) {
    return null
  }
  const note =
    intent.command === 'answer'
      ? intent.answerText?.trim()
      : intent.precedent
        ? intent.precedent.rationale
        : undefined
  return {
    itemId: item.id,
    requestId,
    decision: intent.command,
    ...(note ? { note } : {}),
    resolvedAt: resolvedAtIso,
    ...(deviceId ? { deviceId } : {}),
  }
}
