import { Schema } from 'effect'
import { mutableArray, mutableStruct, minValue, maxValue } from '../shared/schema.js'
import {
  normalizeRevisionCheckCommand,
  resolveRevisionChecks,
  type RevisionCheckRecord,
  type RevisionCheckRerunPolicy,
  type RevisionVerificationState,
} from './proof-receipt.js'
import type { RuntimeOverview } from '../runtime/connection/runtime-fleet.js'
import { botWorkSummary } from './bot-work.js'

// ---------------------------------------------------------------------------
// 1. Claims Court: revision-bound verification of agent summary sentences
// ---------------------------------------------------------------------------

export type ClaimVerdict = 'backed' | 'contradicted' | 'stale' | 'unbacked'

export type ExtractedClaim = {
  id: string
  sentence: string
  start: number
  end: number
  commandHint: string
}

export type VerifiedClaim = ExtractedClaim & {
  verdict: ClaimVerdict
  targetRevision?: string
  matchedCheck?: RevisionCheckRecord
  reason: string
}

export type VerifyClaimsOptions = {
  rerunPolicy?: RevisionCheckRerunPolicy
}

type ClaimCategory = 'test' | 'typecheck' | 'lint' | 'build' | 'migrate'

const BACKTICK_CLAIM_PATTERN =
  /`([^`\n]+)`\s+(?:is\s+|are\s+)?(?:pass(?:ed|es|ing)?|succeed(?:ed|s)?|clean|green)\b/gi

const GENERIC_CLAIM_PATTERNS: ReadonlyArray<{ pattern: RegExp; commandHint: ClaimCategory }> = [
  {
    pattern:
      /\b(?:(?:unit|integration|e2e|regression)\s+)?tests?\s+(?:all\s+)?(?:are\s+)?(?:pass(?:ed|es|ing)?|green)\b/gi,
    commandHint: 'test',
  },
  {
    pattern:
      /\btype[\s-]?check(?:s|ing)?\s+(?:all\s+)?(?:is\s+|are\s+)?(?:pass(?:ed|es|ing)?|clean|green)\b/gi,
    commandHint: 'typecheck',
  },
  {
    pattern: /\blint(?:er|ing)?\s+(?:is\s+)?(?:clean|pass(?:ed|es|ing)?|green)\b/gi,
    commandHint: 'lint',
  },
  {
    pattern: /\bbuild\s+(?:succeed(?:ed|s)?|pass(?:ed|es)?|is\s+green)\b/gi,
    commandHint: 'build',
  },
  {
    pattern: /\bmigrations?\s+(?:is\s+|are\s+)?reversible\b/gi,
    commandHint: 'migrate',
  },
]

const NEGATION_IN_CLAUSE =
  /\b(?:no|not|never|didn't|did\s+not|doesn't|does\s+not|haven't|have\s+not|hasn't|has\s+not|won't|will\s+not|can't|cannot|couldn't|could\s+not|wouldn't|would\s+not|unable\s+to|failed\s+to|without|hardly|barely)\b/i

function splitClaimSentences(
  text: string,
): Array<{ sentence: string; start: number; end: number }> {
  const results: Array<{ sentence: string; start: number; end: number }> = []
  let inBacktick = false
  let chunkStart = 0

  const flush = (chunkEnd: number) => {
    const raw = text.slice(chunkStart, chunkEnd)
    const trimmed = raw.trim()
    if (trimmed) {
      const leadingSpaces = raw.indexOf(trimmed)
      const start = chunkStart + leadingSpaces
      results.push({ sentence: trimmed, start, end: start + trimmed.length })
    }
    chunkStart = chunkEnd
  }

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]
    if (ch === '`') {
      inBacktick = !inBacktick
      continue
    }
    if (ch === '\n') {
      inBacktick = false
      flush(i)
      chunkStart = i + 1
      continue
    }
    if (!inBacktick && (ch === '.' || ch === '!' || ch === '?')) {
      const next = text[i + 1]
      if (next === undefined || /\s/.test(next)) {
        flush(i + 1)
      }
    }
  }
  if (chunkStart < text.length) {
    flush(text.length)
  }
  return results
}

function isNegatedClaimMatch(sentence: string, matchStart: number): boolean {
  const prefix = sentence.slice(0, matchStart)
  const clause = prefix.split(/[,;:]|\b(?:and|but|while|whereas)\b/i).pop() ?? prefix
  return NEGATION_IN_CLAUSE.test(clause)
}

/** Deterministically extract check/command claims from an assistant reply. */
export function extractClaims(text: string): ExtractedClaim[] {
  const claims: ExtractedClaim[] = []
  let index = 0

  for (const { sentence, start, end } of splitClaimSentences(text)) {
    const matches: Array<{ pos: number; end: number; commandHint: string }> = []
    const seenHints = new Set<string>()

    BACKTICK_CLAIM_PATTERN.lastIndex = 0
    let hit: RegExpExecArray | null
    while ((hit = BACKTICK_CLAIM_PATTERN.exec(sentence)) !== null) {
      if (isNegatedClaimMatch(sentence, hit.index)) continue
      const commandHint = hit[1]?.trim() ?? ''
      if (!commandHint) continue
      const normalized = normalizeRevisionCheckCommand(commandHint)
      if (seenHints.has(normalized)) continue
      seenHints.add(normalized)
      matches.push({ pos: hit.index, end: hit.index + hit[0].length, commandHint })
    }

    for (const rule of GENERIC_CLAIM_PATTERNS) {
      rule.pattern.lastIndex = 0
      while ((hit = rule.pattern.exec(sentence)) !== null) {
        if (isNegatedClaimMatch(sentence, hit.index)) continue
        const hitStart = hit.index
        const hitEnd = hit.index + hit[0].length
        const overlapsExisting = matches.some(
          (existing) => hitStart < existing.end && hitEnd > existing.pos,
        )
        if (overlapsExisting) continue
        if (seenHints.has(rule.commandHint)) continue
        seenHints.add(rule.commandHint)
        matches.push({ pos: hitStart, end: hitEnd, commandHint: rule.commandHint })
      }
    }

    matches.sort((a, b) => a.pos - b.pos)
    for (const matched of matches) {
      claims.push({
        id: `claim-${index++}`,
        sentence,
        start,
        end,
        commandHint: matched.commandHint,
      })
    }
  }

  return claims
}

const GENERIC_CATEGORIES = new Set<ClaimCategory>(['test', 'typecheck', 'lint', 'build', 'migrate'])

const CATEGORY_RUNNERS: Readonly<Record<ClaimCategory, ReadonlySet<string>>> = {
  test: new Set([
    'vitest',
    'jest',
    'pytest',
    'mocha',
    'ava',
    'tap',
    'rspec',
    'phpunit',
    'ctest',
    'playwright',
    'cypress',
  ]),
  typecheck: new Set(['tsc', 'vue-tsc', 'pyright', 'mypy', 'pyre', 'flow', 'typecheck']),
  lint: new Set([
    'lint',
    'eslint',
    'oxlint',
    'biome',
    'stylelint',
    'ruff',
    'flake8',
    'pylint',
    'rubocop',
    'golangci-lint',
    'shellcheck',
    'hadolint',
    'clippy',
  ]),
  build: new Set(['build', 'tsup', 'webpack', 'esbuild', 'rollup', 'parcel']),
  migrate: new Set(['migrate', 'alembic', 'flyway', 'liquibase']),
}

const CATEGORY_SUBTOKENS: Readonly<Record<ClaimCategory, ReadonlySet<string>>> = {
  test: new Set([
    'test',
    'tests',
    'vitest',
    'jest',
    'pytest',
    'mocha',
    'rspec',
    'phpunit',
    'ctest',
  ]),
  typecheck: new Set(['typecheck', 'typechecks', 'tsc']),
  lint: new Set(['lint', 'linter', 'linting', 'eslint', 'oxlint', 'biome', 'clippy', 'ruff']),
  build: new Set(['build', 'compile', 'bundle']),
  migrate: new Set(['migrate', 'migration', 'migrations']),
}

function splitShellSegments(command: string): string[] {
  const segments: string[] = []
  let current = ''
  let quote: "'" | '"' | null = null

  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i]!
    if (quote) {
      current += ch
      if (ch === quote && command[i - 1] !== '\\') quote = null
      continue
    }
    if (ch === "'" || ch === '"') {
      quote = ch
      current += ch
      continue
    }
    if (ch === ';' || ch === '\n') {
      if (current.trim()) segments.push(current.trim())
      current = ''
      continue
    }
    if ((ch === '&' && command[i + 1] === '&') || (ch === '|' && command[i + 1] === '|')) {
      if (current.trim()) segments.push(current.trim())
      current = ''
      i += 1
      continue
    }
    if (ch === '|') {
      if (current.trim()) segments.push(current.trim())
      current = ''
      continue
    }
    current += ch
  }
  if (current.trim()) segments.push(current.trim())

  return segments.map((segment) => {
    let cleaned = normalizeRevisionCheckCommand(segment)
    const envPrefix = /^[a-z_][a-z0-9_]*=(?:"[^"]*"|'[^']*'|[^\s]+)\s+/i
    while (envPrefix.test(cleaned)) {
      cleaned = cleaned.replace(envPrefix, '').trim()
    }
    if (/^(?:env|exec)\s+/i.test(cleaned)) {
      cleaned = cleaned.replace(/^(?:env|exec)\s+/i, '').trim()
    }
    return cleaned
  })
}

function tokenizeSegment(segment: string): string[] {
  return segment
    .split(/\s+/)
    .map((token) => token.replace(/^['"]|['"]$/g, ''))
    .filter(Boolean)
}

const VALUE_FLAGS = new Set([
  '--filter',
  '-f',
  '--cwd',
  '-c',
  '--dir',
  '--config',
  '--project',
  '-p',
  '--prefix',
  '--workspace',
  '-w',
  '--file',
])

const taskRunners = new Set([
  'npm',
  'pnpm',
  'yarn',
  'bun',
  'npx',
  'vp',
  'turbo',
  'nx',
  'cargo',
  'go',
  'make',
  'deno',
  'uv',
  'poetry',
  'python',
  'python3',
  'dotnet',
  'gradle',
  'gradlew',
  'mvn',
])

function segmentMatchesCategory(segment: string, category: ClaimCategory): boolean {
  const tokens = tokenizeSegment(segment.toLowerCase())
  if (
    !tokens.length ||
    tokens.some((token) =>
      [
        '-h',
        '--help',
        '--version',
        '--list',
        '--listtests',
        '--collect-only',
        '--dry-run',
      ].includes(token),
    )
  )
    return false
  const executable = tokens[0]!.split('/').pop()!
  if (executable === 'node') return category === 'test' && tokens[1] === '--test'
  if (CATEGORY_RUNNERS[category].has(executable)) return true
  if (!taskRunners.has(executable)) return false
  for (let i = 1; i < tokens.length; i++) {
    const token = tokens[i]!
    if (token.startsWith('-')) {
      if (VALUE_FLAGS.has(token)) i++
      continue
    }
    if (['exec', 'run', 'run-script', 'vp', 'turbo', 'nx'].includes(token)) continue
    const script = token.split(':')[0]!
    return (
      CATEGORY_SUBTOKENS[category].has(script) ||
      CATEGORY_RUNNERS[category].has(script) ||
      (category === 'typecheck' && ['type-check', 'types-check', 'check:types'].includes(token))
    )
  }
  return false
}

function commandMatchesHint(command: string, hint: string): boolean {
  const normalizedCommand = normalizeRevisionCheckCommand(command)
  const normalizedHint = normalizeRevisionCheckCommand(hint)
  if (!normalizedCommand || !normalizedHint) return false
  const segments = splitShellSegments(command)
  if (
    !GENERIC_CATEGORIES.has(normalizedHint as ClaimCategory) &&
    normalizedCommand === normalizedHint
  )
    return true
  // A successful compound command can conceal a failed or skipped earlier check.
  if (segments.length !== 1 || /[|;&]/.test(command)) return false
  return GENERIC_CATEGORIES.has(normalizedHint as ClaimCategory)
    ? segmentMatchesCategory(segments[0]!, normalizedHint as ClaimCategory)
    : segments[0] === normalizedHint
}

/**
 * Verify every extracted claim against `RevisionCheckRecord`s for `targetRevision`.
 * Strict no-false-green rule: a claim is `backed` ONLY when a passing check matches
 * both the command hint AND the exact `targetRevision`.
 */
export function verifyClaimsAgainstChecks(
  text: string,
  targetRevision: string | undefined,
  checks: readonly RevisionCheckRecord[],
  options: VerifyClaimsOptions = {},
): {
  claims: VerifiedClaim[]
  counts: { backed: number; contradicted: number; stale: number; unbacked: number }
} {
  const extracted = extractClaims(text)
  const counts = { backed: 0, contradicted: 0, stale: 0, unbacked: 0 }
  const normalizedTarget = targetRevision?.trim() || undefined
  const resolvedChecks = resolveRevisionChecks(checks, {
    rerunPolicy: options.rerunPolicy,
  })

  const claims: VerifiedClaim[] = extracted.map((claim) => {
    if (!normalizedTarget) {
      counts.unbacked += 1
      return {
        ...claim,
        verdict: 'unbacked',
        reason: 'No revision checkpoint attached to verify against',
      }
    }
    const matchingCmd = resolvedChecks.filter((check) =>
      commandMatchesHint(check.command, claim.commandHint),
    )
    const atRevision = matchingCmd.filter((check) => check.revision === normalizedTarget)
    const failed = atRevision.find((check) => check.status === 'failed')
    if (failed) {
      counts.contradicted += 1
      return {
        ...claim,
        verdict: 'contradicted',
        targetRevision: normalizedTarget,
        matchedCheck: failed,
        reason: `Contradicted by failed \`${failed.command}\` at ${normalizedTarget.slice(0, 7)}`,
      }
    }
    const passed = atRevision.find((check) => check.status === 'passed')
    if (passed) {
      counts.backed += 1
      return {
        ...claim,
        verdict: 'backed',
        targetRevision: normalizedTarget,
        matchedCheck: passed,
        reason: `Backed by passing \`${passed.command}\` at ${normalizedTarget.slice(0, 7)}`,
      }
    }
    if (matchingCmd.length > 0) {
      counts.stale += 1
      return {
        ...claim,
        verdict: 'stale',
        targetRevision: normalizedTarget,
        matchedCheck: matchingCmd[0],
        reason: `Stale: last checked at ${matchingCmd[0]!.revision.slice(0, 7)}, not ${normalizedTarget.slice(0, 7)}`,
      }
    }
    counts.unbacked += 1
    return {
      ...claim,
      verdict: 'unbacked',
      targetRevision: normalizedTarget,
      reason: `No evidence for \`${claim.commandHint}\` at ${normalizedTarget.slice(0, 7)}`,
    }
  })
  return { claims, counts }
}

// ---------------------------------------------------------------------------
// 2. Precedent: revocable deny-only rules learned from voice/UI rationales
// ---------------------------------------------------------------------------

export const precedentRuleSchema = mutableStruct({
  id: minValue(Schema.String, 1),
  category: Schema.Literals(['auth', 'migration', 'ci_cd', 'infra', 'lockfile', 'security', 'any']),
  /** Optional UTC weekday 0 (Sun) .. 6 (Sat). */
  weekday: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 6 }))),
  rationale: maxValue(minValue(Schema.String, 1), 300),
  source: Schema.Literals(['voice', 'desktop', 'mobile']),
  createdAt: minValue(Schema.String, 1),
  appliedCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  revokedAt: Schema.optional(Schema.String),
})
export type PrecedentRule = Schema.Schema.Type<typeof precedentRuleSchema>

export type PrecedentEvaluation =
  | { action: 'deny'; rule: PrecedentRule; rationale: string }
  | { action: 'none' }

const WEEKDAY_NAMES: ReadonlyArray<readonly [string, number]> = [
  ['sunday', 0],
  ['monday', 1],
  ['tuesday', 2],
  ['wednesday', 3],
  ['thursday', 4],
  ['friday', 5],
  ['saturday', 6],
]

const CATEGORY_KEYWORDS: ReadonlyArray<readonly [RegExp, PrecedentRule['category']]> = [
  [/\bmigrat(?:ion|ions|e)\b/i, 'migration'],
  [/\bauth|token|oauth|session\b/i, 'auth'],
  [/\bci|workflow|pipeline|deploy\b/i, 'ci_cd'],
  [/\binfra|docker|k8s|terraform\b/i, 'infra'],
  [/\blockfile|pnpm-lock|package-lock\b/i, 'lockfile'],
  [/\bsecurity|secret|key|permission\b/i, 'security'],
]

/** Extract a revocable deny-only precedent from a spoken Car Mode denial rationale. */
export function parseVoicePrecedent(
  transcript: string,
): { category: PrecedentRule['category']; weekday?: number; rationale: string } | undefined {
  const cleaned = transcript.trim()
  if (!/^(?:deny|reject|no|block)\b/i.test(cleaned)) return undefined
  const rationale = cleaned.replace(/^(?:deny|reject|no|block)[\s.,:;!-]*/i, '').trim()
  if (rationale.length < 6) return undefined
  let category: PrecedentRule['category'] = 'any'
  for (const [pattern, cat] of CATEGORY_KEYWORDS) {
    if (pattern.test(rationale)) {
      category = cat
      break
    }
  }
  let weekday: number | undefined
  const lower = rationale.toLowerCase()
  for (const [name, day] of WEEKDAY_NAMES) {
    if (lower.includes(name)) {
      weekday = day
      break
    }
  }
  return { category, weekday, rationale }
}

/**
 * Evaluate active precedents. By design (and proven in Lean/TLA2/Bend), a precedent
 * can ONLY pre-select `deny` or return `none`—never silently auto-approve.
 */
export function evaluatePrecedents(
  rules: readonly PrecedentRule[],
  context: { category: PrecedentRule['category']; weekday: number },
): PrecedentEvaluation {
  for (const rule of rules) {
    if (rule.revokedAt) continue
    const catMatch = rule.category === 'any' || rule.category === context.category
    const dayMatch = rule.weekday === undefined || rule.weekday === context.weekday
    if (catMatch && dayMatch) {
      return { action: 'deny', rule, rationale: rule.rationale }
    }
  }
  return { action: 'none' }
}

// ---------------------------------------------------------------------------
// 3. Treaties: pre-emptive ownership agreements between colliding threads
// ---------------------------------------------------------------------------

export const threadTreatySchema = mutableStruct({
  id: minValue(Schema.String, 1),
  threadAId: minValue(Schema.String, 1),
  threadBId: minValue(Schema.String, 1),
  filePath: minValue(Schema.String, 1),
  threadAOwnedPaths: mutableArray(Schema.String),
  threadBOwnedPaths: mutableArray(Schema.String),
  summary: minValue(Schema.String, 1),
  status: Schema.Literals(['proposed', 'signed', 'held', 'violated', 'declined']),
  createdAt: minValue(Schema.String, 1),
  updatedAt: minValue(Schema.String, 1),
})
export type ThreadTreaty = Schema.Schema.Type<typeof threadTreatySchema>

/** Verify whether two threads honored their signed disjoint ownership treaty. */
export function evaluateTreatyStatus(
  treaty: ThreadTreaty,
  threadAEdited: readonly string[],
  threadBEdited: readonly string[],
): ThreadTreaty['status'] {
  if (treaty.status !== 'signed') return treaty.status
  const aForbidden = new Set(treaty.threadBOwnedPaths)
  const bForbidden = new Set(treaty.threadAOwnedPaths)
  const aViolated = threadAEdited.some((p) => aForbidden.has(p))
  const bViolated = threadBEdited.some((p) => bForbidden.has(p))
  return aViolated || bViolated ? 'violated' : 'held'
}

// ---------------------------------------------------------------------------
// 4. On-Command Real-Phone Distributed Race Gate (Single-Winner & Idempotent)
// ---------------------------------------------------------------------------

export type RaceGateRequest = {
  requestId: string
  deviceId: string
  label: string
  status: 'held' | 'won' | 'lost'
}

export type RaceGateState = {
  gateId: string
  resource: string
  winnerRequestId: string | null
  appliedReleaseIds: string[]
  requests: RaceGateRequest[]
}

export function createRaceGate(gateId: string, resource: string): RaceGateState {
  return {
    gateId,
    resource,
    winnerRequestId: null,
    appliedReleaseIds: [],
    requests: [],
  }
}

export function holdRaceRequest(
  state: RaceGateState,
  input: { requestId: string; deviceId: string; label: string },
): RaceGateState {
  if (state.requests.some((r) => r.requestId === input.requestId)) return state
  return {
    ...state,
    requests: [...state.requests, { ...input, status: 'held' }],
  }
}

/** Release one held device request in operator-chosen order. Idempotent on `releaseId`. */
export function releaseRaceRequest(
  state: RaceGateState,
  requestId: string,
  releaseId: string,
): RaceGateState {
  if (state.appliedReleaseIds.includes(releaseId)) return state
  const target = state.requests.find((r) => r.requestId === requestId)
  if (!target || target.status !== 'held') return state
  const won = state.winnerRequestId === null
  return {
    ...state,
    winnerRequestId: won ? requestId : state.winnerRequestId,
    appliedReleaseIds: [...state.appliedReleaseIds, releaseId],
    requests: state.requests.map((r) =>
      r.requestId === requestId ? { ...r, status: won ? 'won' : 'lost' } : r,
    ),
  }
}

// ---------------------------------------------------------------------------
// 5. Quantum Worktrees, Bot Standup & Recovery Capsules
// ---------------------------------------------------------------------------

export type QuantumCandidate = {
  id: string
  label: string
  passed: boolean
  elapsedMs?: number
  samples?: number
  p95Ms?: number
  memoryMb?: number
  pixelDiffRatio?: number
}

/** Rank competing parallel worktree implementations: passing first, then lowest p95 & pixel diff. */
export function rankQuantumCandidates(candidates: readonly QuantumCandidate[]): QuantumCandidate[] {
  return [...candidates].sort((a, b) => {
    if (a.passed !== b.passed) return a.passed ? -1 : 1
    for (const key of ['p95Ms', 'elapsedMs', 'pixelDiffRatio', 'memoryMb'] as const) {
      const first = a[key]
      const second = b[key]
      if (first === undefined && second === undefined) continue
      if (first === undefined) return 1
      if (second === undefined) return -1
      if (first !== second) return first - second
    }
    return 0
  })
}

export type BotStandupEntry = {
  runtimeId: string
  runtimeName: string
  botId: string
  botName: string
  done: number
  doing: number
  needsYou: number
  line: string
}

/** Synthesize a 90-second fleet-wide Done / Doing / Needs you standup across all paired computers. */
export function buildBotStandup(overviews: readonly RuntimeOverview[]): BotStandupEntry[] {
  const entries: BotStandupEntry[] = []
  for (const overview of overviews) {
    const tasks = overview.snapshot?.workspace?.tasks ?? []
    const bots = tasks.filter((task) => !!task.bot && !task.archivedAt)
    for (const bot of bots) {
      const work = botWorkSummary(
        bot,
        tasks,
        overview.snapshot?.workspace?.automations ?? [],
        overview.snapshot?.runs ?? [],
      )
      const done = work.review
      const doing = work.running
      const needsYou = work.failed + (bot.waitingForFeedback ? 1 : 0)
      const parts: string[] = []
      if (done > 0) parts.push(`${done} ready`)
      if (doing > 0) parts.push(`${doing} running`)
      if (needsYou > 0) parts.push(`${needsYou} needs you`)
      entries.push({
        runtimeId: overview.profile.id,
        runtimeName: overview.profile.name,
        botId: bot.id,
        botName: bot.title,
        done,
        doing,
        needsYou,
        line: parts.length ? `${bot.title}: ${parts.join(', ')}.` : `${bot.title}: all clear.`,
      })
    }
  }
  return entries.sort((a, b) => b.needsYou - a.needsYou || b.doing - a.doing)
}

export type RecoveryCapsule = {
  culpritCommit: string
  failedCheck: string
  patchSummary: string
  proofState: RevisionVerificationState
  canOneTapApply: boolean
}

export function buildRecoveryCapsule(input: {
  culpritCommit: string
  failedCheck: string
  patchSummary: string
  proofState: RevisionVerificationState
}): RecoveryCapsule {
  return {
    ...input,
    canOneTapApply: input.proofState === 'passed',
  }
}

/** Prefill a Bot creation draft from an existing thread that worked well ("Make this a Bot"). */
export function buildBotDraftFromThread(task: {
  title: string
  repositoryId?: string
  messages?: readonly { role: string; text: string }[]
}): { title: string; objective: string; repositoryId?: string } {
  const firstUser = task.messages?.find((m) => m.role === 'user' && m.text.trim())?.text.trim()
  return {
    title: task.title.trim() || 'New Bot',
    objective: firstUser || task.title.trim(),
    ...(task.repositoryId ? { repositoryId: task.repositoryId } : {}),
  }
}
