import { Schema } from 'effect'
import {
  isoDateTime,
  maxValue,
  minValue,
  mutableArray,
  mutableStruct,
  uuidSchema,
} from '../shared/schema.js'

export const botSuggestionFeedbackKindSchema = Schema.Literals(['useful', 'not_useful'])
export type BotSuggestionFeedbackKind = Schema.Schema.Type<typeof botSuggestionFeedbackKindSchema>

export const botProactiveRuleSchema = mutableStruct({
  id: uuidSchema,
  text: maxValue(minValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 1), 300),
  source: Schema.Literals(['manual', 'feedback']),
  createdAt: isoDateTime(Schema.String),
})
export type BotProactiveRule = Schema.Schema.Type<typeof botProactiveRuleSchema>

export const botDigestConfigSchema = mutableStruct({
  enabled: Schema.Boolean,
  /** Optional Chief-of-Staff Bot ID that receives the aggregated digest. */
  chiefBotId: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
  /** Cron expression (default: 08:00 weekdays). */
  schedule: maxValue(minValue(Schema.String, 1), 120),
  timezone: maxValue(minValue(Schema.String, 1), 100),
  lastDigestAt: Schema.optional(isoDateTime(Schema.String)),
})
export type BotDigestConfig = Schema.Schema.Type<typeof botDigestConfigSchema>

export const defaultBotDigestConfig = (timezone = 'UTC'): BotDigestConfig => ({
  enabled: false,
  schedule: '0 8 * * 1-5',
  timezone,
})

export const botDigestEntrySchema = mutableStruct({
  botId: maxValue(minValue(Schema.String, 1), 200),
  botName: maxValue(Schema.String, 200),
  openSuggestions: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  waitingItems: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  highlights: maxValue(mutableArray(maxValue(Schema.String, 300)), 10),
})
export type BotDigestEntry = Schema.Schema.Type<typeof botDigestEntrySchema>

export const botDigestPreviewSchema = mutableStruct({
  generatedAt: isoDateTime(Schema.String),
  totalOpenSuggestions: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  totalWaitingItems: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  entries: maxValue(mutableArray(botDigestEntrySchema), 50),
  markdown: maxValue(Schema.String, 24000),
})
export type BotDigestPreview = Schema.Schema.Type<typeof botDigestPreviewSchema>

export const routineConditionSampleSchema = mutableStruct({
  id: maxValue(minValue(Schema.String, 1), 200),
  title: maxValue(Schema.String, 300),
  text: maxValue(Schema.String, 8000),
  source: Schema.optional(maxValue(Schema.String, 120)),
  timestamp: Schema.optional(isoDateTime(Schema.String)),
})
export type RoutineConditionSample = Schema.Schema.Type<typeof routineConditionSampleSchema>

export const routineConditionTestRequestSchema = mutableStruct({
  condition: maxValue(minValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 1), 600),
  samples: maxValue(mutableArray(routineConditionSampleSchema), 25),
})
export type RoutineConditionTestRequest = Schema.Schema.Type<
  typeof routineConditionTestRequestSchema
>

export const routineConditionEvaluationSchema = mutableStruct({
  id: maxValue(minValue(Schema.String, 1), 200),
  title: maxValue(Schema.String, 300),
  matched: Schema.Boolean,
  reason: maxValue(Schema.String, 400),
})
export type RoutineConditionEvaluation = Schema.Schema.Type<typeof routineConditionEvaluationSchema>

export const routineConditionTestResultSchema = mutableStruct({
  condition: maxValue(Schema.String, 600),
  matchedCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  totalCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  evaluations: maxValue(mutableArray(routineConditionEvaluationSchema), 25),
})
export type RoutineConditionTestResult = Schema.Schema.Type<typeof routineConditionTestResultSchema>

const STOP_WORDS = new Set([
  'only',
  'when',
  'if',
  'the',
  'a',
  'an',
  'is',
  'are',
  'for',
  'about',
  'with',
  'from',
  'that',
  'this',
  'and',
  'or',
  'in',
  'on',
  'of',
  'to',
  'it',
  'its',
  'any',
  'has',
  'have',
])

/** Deterministic read-only condition dry-run evaluator for natural-language / filter rules.
 * Supports quoted phrases, `not`/`without`/`exclude` negations, numeric thresholds (`over N`, `>= N`),
 * and keyword matching so users can test event triggers against real recent items at zero token cost. */
export function evaluateRoutineConditionSample(
  condition: string,
  sample: Pick<RoutineConditionSample, 'id' | 'title' | 'text'>,
): RoutineConditionEvaluation {
  const haystack = `${sample.title}\n${sample.text}`.toLowerCase()
  const raw = condition.trim()
  const lower = raw.toLowerCase()

  // 1. Numeric threshold check: "over 1000", "> 500", "at least 10", ">= 50"
  const numMatch = lower.match(
    /(?:over|above|greater than|at least|>=|>)\s*\$?\s*([\d,]+(?:\.\d+)?)/,
  )
  if (numMatch) {
    const threshold = Number(numMatch[1]!.replace(/,/g, ''))
    const numbers = [...haystack.matchAll(/\$?\s*([\d,]+(?:\.\d+)?)/g)]
      .map((m) => Number(m[1]!.replace(/,/g, '')))
      .filter((n) => Number.isFinite(n))
    const inclusive = lower.includes('at least') || lower.includes('>=')
    const passed = numbers.some((n) => (inclusive ? n >= threshold : n > threshold))
    if (!passed) {
      return {
        id: sample.id,
        title: sample.title,
        matched: false,
        reason: `No number in item met threshold (${inclusive ? '>=' : '>'} ${threshold}).`,
      }
    }
  }

  // 2. Quoted phrases must match verbatim (case-insensitive)
  const phrases = [...raw.matchAll(/"([^"]+)"/g)]
    .map((m) => m[1]!.trim().toLowerCase())
    .filter(Boolean)
  for (const phrase of phrases) {
    if (!haystack.includes(phrase)) {
      return {
        id: sample.id,
        title: sample.title,
        matched: false,
        reason: `Missing required phrase "${phrase}".`,
      }
    }
  }

  // 3. Negated terms ("not spam", "without draft", "exclude bot")
  const negations = [
    ...lower.matchAll(/\b(?:not|without|exclude|ignore)\s+([a-z0-9_-]{3,})\b/g),
  ].map((m) => m[1]!)
  for (const neg of negations) {
    if (haystack.includes(neg)) {
      return {
        id: sample.id,
        title: sample.title,
        matched: false,
        reason: `Excluded by negated term "${neg}".`,
      }
    }
  }

  // 4. Meaningful positive keywords
  const stripped = lower
    .replace(/"[^"]+"/g, ' ')
    .replace(/\b(?:not|without|exclude|ignore)\s+[a-z0-9_-]+\b/g, ' ')
    .replace(/(?:over|above|greater than|at least|>=|>)\s*\$?\s*[\d,]+(?:\.\d+)?/g, ' ')
  const tokens = stripped.split(/[^a-z0-9_-]+/).filter((w) => w.length >= 3 && !STOP_WORDS.has(w))
  const uniqueTokens = [...new Set(tokens)]

  if (!uniqueTokens.length) {
    return {
      id: sample.id,
      title: sample.title,
      matched: true,
      reason:
        phrases.length || numMatch
          ? 'Matched all threshold and phrase checks.'
          : 'Condition matched.',
    }
  }

  const hits = uniqueTokens.filter((token) => haystack.includes(token))
  const minHits =
    uniqueTokens.length <= 2 ? uniqueTokens.length : Math.ceil(uniqueTokens.length * 0.5)
  if (hits.length >= minHits) {
    return {
      id: sample.id,
      title: sample.title,
      matched: true,
      reason: `Matched keywords: ${hits.join(', ')}.`,
    }
  }
  return {
    id: sample.id,
    title: sample.title,
    matched: false,
    reason: `Matched ${hits.length}/${uniqueTokens.length} keywords (${hits.join(', ') || 'none'}).`,
  }
}
