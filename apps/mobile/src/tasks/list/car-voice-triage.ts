import {
  ATTENTION_INBOX_LABELS,
  parseVoicePrecedent,
  type AttentionInboxItem,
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

const COMMAND_PATTERNS: ReadonlyArray<[VoiceTriageCommand, RegExp]> = [
  ['stop', /\b(stop|cancel|quiet|exit|quit)\b/i],
  ['deny', /\b(deny|reject|decline|block|no)\b/i],
  ['approve', /\b(approve|allow|accept|confirm|yes|go ahead)\b/i],
  ['skip', /\b(skip|next|pass)\b/i],
  ['repeat', /\b(repeat|again|what)\b/i],
]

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
