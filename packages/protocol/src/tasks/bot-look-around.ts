import { Schema } from 'effect'
import { isoDateTime, maxValue, minValue, mutableStruct, uuidSchema } from '../shared/schema.js'

export const BOT_SUGGESTION_SUPPRESSION_MS = 7 * 24 * 60 * 60 * 1000
export const LOOK_AROUND_REFUSAL_MESSAGE =
  'Look around is read-only. Emit a suggestion with bot_suggest instead.'

export const botLookAroundConfigSchema = mutableStruct({
  enabled: Schema.Boolean,
  schedule: maxValue(minValue(Schema.String, 1), 120),
  timezone: maxValue(minValue(Schema.String, 1), 100),
  focus: maxValue(Schema.String, 1000),
  respectQuietHours: Schema.Boolean,
})
export type BotLookAroundConfig = Schema.Schema.Type<typeof botLookAroundConfigSchema>

export const defaultBotLookAroundConfig = (timezone = 'UTC'): BotLookAroundConfig => ({
  enabled: false,
  schedule: '0 8,12,16,20 * * 1-5',
  timezone,
  focus: '',
  respectQuietHours: true,
})

export const botSuggestionActionKindSchema = Schema.Literals([
  'bot_item',
  'thread_prepare',
  'response_prepare',
])

export const botSuggestionSchema = mutableStruct({
  id: uuidSchema,
  botId: maxValue(minValue(Schema.String, 1), 200),
  fingerprint: maxValue(minValue(Schema.String, 1), 200),
  title: maxValue(minValue(Schema.String, 1), 200),
  why: maxValue(minValue(Schema.String, 1), 1000),
  link: Schema.optional(maxValue(Schema.String, 2048)),
  proposedAction: botSuggestionActionKindSchema,
  status: Schema.Literals(['open', 'accepted', 'dismissed']),
  suppressedUntil: Schema.optional(isoDateTime(Schema.String)),
  promotedItemId: Schema.optional(uuidSchema),
  createdAt: isoDateTime(Schema.String),
  updatedAt: isoDateTime(Schema.String),
})
export type BotSuggestion = Schema.Schema.Type<typeof botSuggestionSchema>

export const botSuggestToolInputSchema = mutableStruct({
  title: maxValue(minValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 1), 200),
  why: maxValue(minValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 1), 1000),
  link: Schema.optional(maxValue(Schema.String, 2048)),
  proposedAction: Schema.optional(botSuggestionActionKindSchema),
})
export type BotSuggestToolInput = Schema.Schema.Type<typeof botSuggestToolInputSchema>

const SHELL_METACHAR_RE = /[;&|><`\r\n]|\$\(|\$\{/
const ENV_PREFIX_RE = /^[A-Za-z_][A-Za-z0-9_]*=/

const GIT_READ_SUBCOMMANDS = new Set([
  'status',
  'log',
  'diff',
  'show',
  'branch',
  'rev-parse',
  'tag',
  'ls-files',
])
const GIT_FORBIDDEN_FLAGS = new Set([
  '-c',
  '-C',
  '--config',
  '--output',
  '-o',
  '-D',
  '-d',
  '--delete',
  '-m',
  '-M',
  '--move',
  '--copy',
  '-f',
  '--force',
  '--upload-pack',
  '--exec',
])

const GH_READ_DOMAINS = new Set(['pr', 'issue', 'run', 'workflow'])
const GH_READ_ACTIONS = new Set(['list', 'view', 'status', 'checks', 'diff'])

const SIMPLE_READ_BINS = new Set(['ls', 'rg', 'cat', 'head', 'tail', 'wc', 'find'])
const GENERAL_FORBIDDEN_FLAGS = new Set([
  '-o',
  '--output',
  '-i',
  '--in-place',
  '-f',
  '--force',
  '-exec',
  '--exec',
  '-execdir',
  '-ok',
  '-delete',
  '--delete',
  '--write',
])

export type LookAroundCommandDecision =
  | { allowed: true; binary: string }
  | { allowed: false; refusal: string; reason: string }

/** Runtime-enforced read-only command gate for Look Around mode (never prompt-only).
 * Mirrors `BotLookAround.commandAllowed` in Lean 4. */
export function evaluateLookAroundCommand(rawCommand: string): LookAroundCommandDecision {
  const trimmed = rawCommand.trim()
  if (!trimmed) {
    return { allowed: false, refusal: LOOK_AROUND_REFUSAL_MESSAGE, reason: 'empty-command' }
  }
  if (SHELL_METACHAR_RE.test(trimmed)) {
    return { allowed: false, refusal: LOOK_AROUND_REFUSAL_MESSAGE, reason: 'shell-metachar' }
  }

  const tokens = trimmed.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) ?? []
  if (!tokens.length) {
    return { allowed: false, refusal: LOOK_AROUND_REFUSAL_MESSAGE, reason: 'empty-command' }
  }
  if (ENV_PREFIX_RE.test(tokens[0]!)) {
    return { allowed: false, refusal: LOOK_AROUND_REFUSAL_MESSAGE, reason: 'env-prefix' }
  }

  const clean = (token: string) => token.replace(/^["']|["']$/g, '')
  const bin = clean(tokens[0]!)
  const args = tokens.slice(1).map(clean)

  for (const arg of args) {
    const flagName = arg.includes('=') ? arg.slice(0, arg.indexOf('=')) : arg
    if (GENERAL_FORBIDDEN_FLAGS.has(flagName)) {
      return { allowed: false, refusal: LOOK_AROUND_REFUSAL_MESSAGE, reason: 'forbidden-flag' }
    }
  }

  if (bin === 'git') {
    const sub = args[0]
    if (!sub || !GIT_READ_SUBCOMMANDS.has(sub)) {
      return {
        allowed: false,
        refusal: LOOK_AROUND_REFUSAL_MESSAGE,
        reason: 'git-subcommand-denied',
      }
    }
    for (const arg of args.slice(1)) {
      const flagName = arg.includes('=') ? arg.slice(0, arg.indexOf('=')) : arg
      if (GIT_FORBIDDEN_FLAGS.has(flagName)) {
        return { allowed: false, refusal: LOOK_AROUND_REFUSAL_MESSAGE, reason: 'git-flag-denied' }
      }
    }
    return { allowed: true, binary: 'git' }
  }

  if (bin === 'gh') {
    const domain = args[0]
    const action = args[1]
    if (!domain || !action || !GH_READ_DOMAINS.has(domain) || !GH_READ_ACTIONS.has(action)) {
      return {
        allowed: false,
        refusal: LOOK_AROUND_REFUSAL_MESSAGE,
        reason: 'gh-subcommand-denied',
      }
    }
    return { allowed: true, binary: 'gh' }
  }

  if (SIMPLE_READ_BINS.has(bin)) {
    return { allowed: true, binary: bin }
  }

  return { allowed: false, refusal: LOOK_AROUND_REFUSAL_MESSAGE, reason: 'binary-not-allowlisted' }
}

/** Deterministic fingerprint for deduplicating repeated Look Around suggestions across runs. */
export function computeBotSuggestionFingerprint(
  botId: string,
  title: string,
  link?: string,
): string {
  const normLink = (link ?? '').trim().toLowerCase().replace(/\/+$/, '')
  const normTitle = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 2)
    .slice(0, 8)
    .join('-')
  return `${botId}::${normLink || normTitle}`.slice(0, 200)
}

/** Check whether a matching fingerprint is suppressed (within 7 days of dismiss/accept).
 * Mirrors `BotLookAround.isSuppressed` in Lean 4. */
export function isSuggestionSuppressed(
  existing: Pick<BotSuggestion, 'status' | 'suppressedUntil'> | undefined,
  nowMs: number,
): boolean {
  if (!existing) return false
  if (existing.status === 'open') return true
  if (!existing.suppressedUntil) return false
  const untilMs = Date.parse(existing.suppressedUntil)
  return Number.isFinite(untilMs) && untilMs > nowMs
}
