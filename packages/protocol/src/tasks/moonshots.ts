import { Schema } from 'effect'
import { mutableArray, mutableStruct, minValue, maxValue } from '../shared/schema.js'
import type { RevisionCheckRecord, RevisionVerificationState } from './proof-receipt.js'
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

const CLAIM_PATTERNS: ReadonlyArray<{ pattern: RegExp; commandHint: string }> = [
  { pattern: /`([^`]+)`\s+(?:pass(?:ed|es)?|succeed(?:ed|s)?|clean|green)/i, commandHint: '$1' },
  { pattern: /\b(?:unit\s+)?tests?\s+(?:all\s+)?pass(?:ed|es)?\b/i, commandHint: 'test' },
  { pattern: /\btypecheck(?:s|ing)?\s+(?:all\s+)?pass(?:ed|es)?\b/i, commandHint: 'typecheck' },
  { pattern: /\blint(?:er|ing)?\s+(?:is\s+)?(?:clean|pass(?:ed|es)?)\b/i, commandHint: 'lint' },
  { pattern: /\bbuild\s+(?:succeed(?:ed|s)?|pass(?:ed|es)?|is\s+green)\b/i, commandHint: 'build' },
  { pattern: /\bmigration\s+(?:is\s+)?reversible\b/i, commandHint: 'migrate' },
]

/** Deterministically extract check/command claims from an assistant reply. */
export function extractClaims(text: string): ExtractedClaim[] {
  const claims: ExtractedClaim[] = []
  const sentenceRegex = /[^.!?\n]+[.!?]?/g
  let match: RegExpExecArray | null
  let index = 0
  while ((match = sentenceRegex.exec(text)) !== null) {
    const raw = match[0]
    const sentence = raw.trim()
    if (!sentence) continue
    for (const rule of CLAIM_PATTERNS) {
      const hit = rule.pattern.exec(sentence)
      if (!hit) continue
      const commandHint = rule.commandHint === '$1' && hit[1] ? hit[1].trim() : rule.commandHint
      claims.push({
        id: `claim-${index++}`,
        sentence,
        start: match.index + raw.indexOf(sentence),
        end: match.index + raw.indexOf(sentence) + sentence.length,
        commandHint,
      })
      break
    }
  }
  return claims
}

function commandMatchesHint(command: string, hint: string): boolean {
  const cmd = command.toLowerCase()
  const target = hint.toLowerCase()
  return cmd.includes(target)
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
): {
  claims: VerifiedClaim[]
  counts: { backed: number; contradicted: number; stale: number; unbacked: number }
} {
  const extracted = extractClaims(text)
  const counts = { backed: 0, contradicted: 0, stale: 0, unbacked: 0 }
  const claims: VerifiedClaim[] = extracted.map((claim) => {
    const matchingCmd = checks.filter((check) =>
      commandMatchesHint(check.command, claim.commandHint),
    )
    if (!targetRevision) {
      counts.unbacked += 1
      return {
        ...claim,
        verdict: 'unbacked',
        reason: 'No revision checkpoint attached to verify against',
      }
    }
    const atRevision = matchingCmd.filter((check) => check.revision === targetRevision)
    const failed = atRevision.find((check) => check.status === 'failed')
    if (failed) {
      counts.contradicted += 1
      return {
        ...claim,
        verdict: 'contradicted',
        targetRevision,
        matchedCheck: failed,
        reason: `Contradicted by failed \`${failed.command}\` at ${targetRevision.slice(0, 7)}`,
      }
    }
    const passed = atRevision.find((check) => check.status === 'passed')
    if (passed) {
      counts.backed += 1
      return {
        ...claim,
        verdict: 'backed',
        targetRevision,
        matchedCheck: passed,
        reason: `Backed by passing \`${passed.command}\` at ${targetRevision.slice(0, 7)}`,
      }
    }
    if (matchingCmd.length > 0) {
      counts.stale += 1
      return {
        ...claim,
        verdict: 'stale',
        targetRevision,
        matchedCheck: matchingCmd[0],
        reason: `Stale: last checked at ${matchingCmd[0]!.revision.slice(0, 7)}, not ${targetRevision.slice(0, 7)}`,
      }
    }
    counts.unbacked += 1
    return {
      ...claim,
      verdict: 'unbacked',
      targetRevision,
      reason: `No evidence for \`${claim.commandHint}\` at ${targetRevision.slice(0, 7)}`,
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
  p95Ms: number
  memoryMb: number
  pixelDiffRatio: number
}

/** Rank competing parallel worktree implementations: passing first, then lowest p95 & pixel diff. */
export function rankQuantumCandidates(candidates: readonly QuantumCandidate[]): QuantumCandidate[] {
  return [...candidates].sort((a, b) => {
    if (a.passed !== b.passed) return a.passed ? -1 : 1
    if (a.p95Ms !== b.p95Ms) return a.p95Ms - b.p95Ms
    if (a.pixelDiffRatio !== b.pixelDiffRatio) return a.pixelDiffRatio - b.pixelDiffRatio
    return a.memoryMb - b.memoryMb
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
