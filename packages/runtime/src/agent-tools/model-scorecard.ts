import {
  decodeResult,
  usageRecordSchema,
  resolveRevisionChecks,
  type RevisionCheckRecord,
  type UsageRecord,
} from '@dovo/protocol'
import type { Services } from '../services.js'

export const MODEL_SCORECARD_MIN_VERIFIED_RUNS = 3
export const MODEL_SCORECARD_MIN_MODELS = 2
export const MODEL_SCORECARD_PASS_RATE_MARGIN = 0.05
export const MODEL_SCORECARD_COST_ADVANTAGE_RATIO = 0.15
export const MODEL_SCORECARD_MIN_RELIABILITY_FLOOR = 0.5
const MODEL_SCORECARD_LIMIT = 25

export type ModelScorecardScope = 'computer' | 'project'
export type ModelScorecardCostCoverage = 'complete' | 'partial' | 'missing'

export type ModelScorecardRoutingStatus =
  | 'recommended'
  | 'runner_up'
  | 'tied'
  | 'insufficient_sample'
  | 'single_model'
  | 'low_pass_rate'
  | 'excluded_mixed'

export type ModelScorecardRoutingReason =
  | 'higher_verified_pass_rate'
  | 'lower_known_cost_at_similar_pass_rate'
  | 'similar_pass_rate_cost_incomplete'
  | 'similar_pass_rate_and_cost'
  | 'below_minimum_sample'
  | 'need_two_comparable_models'
  | 'all_below_reliability_floor'
  | 'mixed_models'

export type ModelScorecardComparisonPeer = {
  provider: string
  model: string
  verifiedRuns: number
  verifiedPassRate: number
  avgCostUsd?: number
  costCoverage: ModelScorecardCostCoverage
}

export type ModelScorecardRouting = {
  status: ModelScorecardRoutingStatus
  reason: ModelScorecardRoutingReason
  minVerifiedRuns: number
  comparableModels: number
  comparedAgainst?: ModelScorecardComparisonPeer
}

export type ModelScorecardRow = {
  provider: string
  model: string
  runs: number
  /** Sum of known costs only (kept as number for legacy clients; check `costCoverage` and `pricedRuns`). */
  totalCostUsd: number
  /** Average tokens over runs with token counts (`0` when `tokenRuns === 0` for legacy clients). */
  avgTokens: number
  scope?: ModelScorecardScope
  completedRuns?: number
  failedRuns?: number
  cancelledRuns?: number
  verifiedRuns?: number
  verifiedPassedRuns?: number
  verifiedFailedRuns?: number
  unverifiedRuns?: number
  verifiedPassRate?: number
  tokenRuns?: number
  pricedRuns?: number
  unpricedRuns?: number
  avgCostUsd?: number
  costCoverage?: ModelScorecardCostCoverage
  mixedModels?: boolean
  routing?: ModelScorecardRouting
}

type StoredUsageRow = {
  id: string
  started_at: string
  value: string
}

type StoredTurnCheckpointRow = {
  task_id: string
  item_id: string
  checkpoint_error: string | null
  checkpoint_after: string | null
  checkpoint_undone: unknown
  checkpoint_restore_pending: unknown
}

type StoredRevisionCheckRow = {
  id: string
  task_id: string
  revision: string
  command: string
  status: string
  exit_code: number | null
  verified_at: string
}

type TurnVerificationOutcome = 'passed' | 'failed' | 'unverified'

type ModelAccumulator = {
  provider: string
  model: string
  mixedModels: boolean
  runs: number
  completedRuns: number
  failedRuns: number
  cancelledRuns: number
  verifiedPassedRuns: number
  verifiedFailedRuns: number
  unverifiedRuns: number
  tokenRuns: number
  totalTokens: number
  pricedRuns: number
  unpricedRuns: number
  knownCostUsd: number
}

type ParsedUsageEntry = {
  external: boolean
  taskId: string
  record: UsageRecord
  turn: UsageRecord['turn']
}

function isFiniteNonNegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

function roundUsd(value: number, decimals = 4): number {
  return Number(value.toFixed(decimals))
}

function roundRate(value: number): number {
  return Number(value.toFixed(4))
}

function parseUsageEntry(row: StoredUsageRow): ParsedUsageEntry | null {
  let raw: unknown
  try {
    raw = JSON.parse(row.value)
  } catch {
    return null
  }
  const record = decodeResult(usageRecordSchema, raw).data
  if (!record || record.turn.status === 'running') return null
  return {
    record,
    turn: record.turn,
    taskId: record.taskId,
    external: row.id.startsWith('external:') || record.origin === 'cli',
  }
}

function resolveTurnTokens(turn: UsageRecord['turn']): number | undefined {
  if (isFiniteNonNegative(turn.tokens)) return turn.tokens
  const usage = turn.tokenUsage
  if (!usage) return undefined
  if (
    isFiniteNonNegative(usage.input) &&
    isFiniteNonNegative(usage.output) &&
    isFiniteNonNegative(usage.cacheRead) &&
    isFiniteNonNegative(usage.cacheWrite)
  ) {
    return usage.input + usage.output + usage.cacheRead + usage.cacheWrite
  }
  return undefined
}

function resolveTurnCostUsd(
  s: Services,
  entry: ParsedUsageEntry,
  mixedModels: boolean,
): number | undefined {
  if (isFiniteNonNegative(entry.turn.estimatedCostUsd)) return entry.turn.estimatedCostUsd
  if (mixedModels || !entry.turn.tokenUsage) return undefined
  const usagePricing = (
    s.store as { usagePricing?: { price: (record: UsageRecord) => UsageRecord } } | undefined
  )?.usagePricing
  if (!usagePricing) return undefined
  try {
    const priced = usagePricing.price(entry.record).turn.estimatedCostUsd
    return isFiniteNonNegative(priced) ? priced : undefined
  } catch {
    return undefined
  }
}

function resolveModelIdentity(turn: UsageRecord['turn']): {
  provider: string
  model: string
  mixedModels: boolean
} {
  const provider = turn.provider.trim() || 'unknown'
  const executedModel = typeof turn.executedModel === 'string' ? turn.executedModel.trim() : ''
  const rawModel = typeof turn.model === 'string' ? turn.model.trim() : ''
  const mixedModels =
    turn.mixedModels === true ||
    executedModel === 'Multiple models' ||
    rawModel === 'Multiple models'
  if (mixedModels) {
    return { provider, model: 'Multiple models', mixedModels: true }
  }
  return {
    provider,
    model: executedModel || rawModel || 'default',
    mixedModels: false,
  }
}

function loadTurnCheckpoints(
  s: Services,
  taskIds: readonly string[],
): Map<string, StoredTurnCheckpointRow> {
  const result = new Map<string, StoredTurnCheckpointRow>()
  if (!taskIds.length) return result
  try {
    const rows = s.db
      .prepare<[string], StoredTurnCheckpointRow>(
        `SELECT
           task_id,
           item_id,
           json_extract(value, '$.checkpoint.error') AS checkpoint_error,
           json_extract(value, '$.checkpoint.after') AS checkpoint_after,
           json_extract(value, '$.checkpoint.undone') AS checkpoint_undone,
           json_extract(value, '$.checkpoint.restorePending') AS checkpoint_restore_pending
         FROM conversation_items
         WHERE kind = 'turn' AND task_id IN (SELECT value FROM json_each(?))`,
      )
      .all(JSON.stringify(taskIds))
    for (const row of rows) {
      result.set(`${row.task_id}\0${row.item_id}`, row)
    }
  } catch {
    // Minimal test databases may omit conversation_items.
  }
  return result
}

function loadRevisionChecks(
  s: Services,
  taskIds: readonly string[],
): {
  byTaskRevision: Map<string, RevisionCheckRecord[]>
} {
  const byTaskRevision = new Map<string, RevisionCheckRecord[]>()
  if (!taskIds.length) return { byTaskRevision }
  try {
    const rows = s.db
      .prepare<[string], StoredRevisionCheckRow>(
        `SELECT id, task_id, revision, command, status, exit_code, verified_at
         FROM revision_checks
         WHERE task_id IN (SELECT value FROM json_each(?))
         ORDER BY verified_at DESC, rowid DESC`,
      )
      .all(JSON.stringify(taskIds))
    for (const row of rows) {
      if (row.status !== 'passed' && row.status !== 'failed') continue
      const record: RevisionCheckRecord = {
        id: row.id,
        revision: row.revision,
        command: row.command,
        status: row.status,
        ...(row.exit_code !== null ? { exitCode: row.exit_code } : {}),
        verifiedAt: row.verified_at,
      }
      const revKey = `${row.task_id}\0${row.revision.trim()}`
      const revList = byTaskRevision.get(revKey)
      if (revList) revList.push(record)
      else byTaskRevision.set(revKey, [record])
    }
  } catch {
    // Databases without revision_checks leave all runs unverified.
  }
  return { byTaskRevision }
}

function outcomeFromChecks(
  records: readonly RevisionCheckRecord[],
  turnStatus: UsageRecord['turn']['status'],
): TurnVerificationOutcome {
  if (!records.length) return 'unverified'
  const resolved = resolveRevisionChecks(records, {
    rerunPolicy: 'latest',
    tieBreaker: 'first',
  })
  if (!resolved.length) return 'unverified'
  if (resolved.some((check) => check.status === 'failed')) return 'failed'
  if (turnStatus === 'completed' && resolved.some((check) => check.status === 'passed')) {
    return 'passed'
  }
  return 'unverified'
}

function attributeTurnVerification(
  entry: ParsedUsageEntry,
  checkpoints: ReadonlyMap<string, StoredTurnCheckpointRow>,
  checksByTaskRevision: ReadonlyMap<string, RevisionCheckRecord[]>,
  claimedRevisions: Set<string>,
): TurnVerificationOutcome {
  if (entry.external || !entry.taskId) return 'unverified'

  const checkpoint = checkpoints.get(`${entry.taskId}\0${entry.turn.id}`)
  if (
    !checkpoint?.checkpoint_after ||
    checkpoint.checkpoint_undone ||
    checkpoint.checkpoint_restore_pending ||
    checkpoint.checkpoint_error
  )
    return 'unverified'
  const revisionKey = entry.taskId + '\0' + checkpoint.checkpoint_after.trim()
  const matching = checksByTaskRevision.get(revisionKey)
  if (!matching?.length || claimedRevisions.has(revisionKey)) return 'unverified'
  claimedRevisions.add(revisionKey)
  return outcomeFromChecks(matching, entry.turn.status)
}

function toComparisonPeer(row: ModelScorecardRow): ModelScorecardComparisonPeer {
  return {
    provider: row.provider,
    model: row.model,
    verifiedRuns: row.verifiedRuns ?? 0,
    verifiedPassRate: row.verifiedPassRate ?? 0,
    ...(row.avgCostUsd !== undefined ? { avgCostUsd: row.avgCostUsd } : {}),
    costCoverage: row.costCoverage ?? 'missing',
  }
}

function compareIdentity(
  a: Pick<ModelScorecardRow, 'provider' | 'model'>,
  b: Pick<ModelScorecardRow, 'provider' | 'model'>,
): number {
  return a.provider.localeCompare(b.provider) || a.model.localeCompare(b.model)
}

function compareByReliability(a: ModelScorecardRow, b: ModelScorecardRow): number {
  const passDiff = (b.verifiedPassRate ?? -1) - (a.verifiedPassRate ?? -1)
  if (Math.abs(passDiff) > 1e-9) return passDiff
  const verifiedDiff = (b.verifiedRuns ?? 0) - (a.verifiedRuns ?? 0)
  if (verifiedDiff !== 0) return verifiedDiff
  const runsDiff = b.runs - a.runs
  if (runsDiff !== 0) return runsDiff
  return compareIdentity(a, b)
}

function routingRank(status: ModelScorecardRoutingStatus | undefined): number {
  switch (status) {
    case 'recommended':
      return 0
    case 'tied':
      return 1
    case 'runner_up':
      return 2
    case 'single_model':
      return 3
    case 'low_pass_rate':
      return 4
    case 'insufficient_sample':
      return 5
    case 'excluded_mixed':
      return 6
    default:
      return 7
  }
}

export type EvaluateModelRoutingOptions = {
  minVerifiedRuns?: number
  minModels?: number
  passRateMargin?: number
  costAdvantageRatio?: number
  minReliabilityFloor?: number
}

/**
 * Pure evidence-based routing recommender over scoped scorecard rows.
 * - Requires recorded verification outcomes (`verifiedRuns >= minVerifiedRuns`) across at least
 *   `minModels` single-model buckets in the same scope.
 * - Never treats missing or partial cost as `$0.00`.
 * - Never recommends a model below `minReliabilityFloor` (50% verified pass rate).
 */
export function evaluateModelRoutingRecommendations(
  rows: readonly ModelScorecardRow[],
  options: EvaluateModelRoutingOptions = {},
): ModelScorecardRow[] {
  const minVerifiedRuns = options.minVerifiedRuns ?? MODEL_SCORECARD_MIN_VERIFIED_RUNS
  const minModels = options.minModels ?? MODEL_SCORECARD_MIN_MODELS
  const passRateMargin = options.passRateMargin ?? MODEL_SCORECARD_PASS_RATE_MARGIN
  const costAdvantageRatio = options.costAdvantageRatio ?? MODEL_SCORECARD_COST_ADVANTAGE_RATIO
  const minReliabilityFloor = options.minReliabilityFloor ?? MODEL_SCORECARD_MIN_RELIABILITY_FLOOR

  const comparable = rows
    .filter(
      (row) =>
        !row.mixedModels &&
        (row.verifiedRuns ?? 0) >= minVerifiedRuns &&
        typeof row.verifiedPassRate === 'number',
    )
    .sort(compareByReliability)

  const comparableCount = comparable.length
  const routingByKey = new Map<string, ModelScorecardRouting>()
  const rowKey = (row: Pick<ModelScorecardRow, 'provider' | 'model' | 'mixedModels'>) =>
    `${row.provider}\0${row.model}\0${row.mixedModels ? '1' : '0'}`

  if (comparableCount >= minModels) {
    const top = comparable[0]!
    const topPassRate = top.verifiedPassRate ?? 0

    if (topPassRate < minReliabilityFloor) {
      for (const candidate of comparable) {
        const peer = comparable.find((other) => other !== candidate)
        routingByKey.set(rowKey(candidate), {
          status: 'low_pass_rate',
          reason: 'all_below_reliability_floor',
          minVerifiedRuns,
          comparableModels: comparableCount,
          ...(peer ? { comparedAgainst: toComparisonPeer(peer) } : {}),
        })
      }
    } else {
      const topBand = comparable.filter(
        (candidate) => topPassRate - (candidate.verifiedPassRate ?? 0) <= passRateMargin,
      )

      if (topBand.length === 1) {
        const runnerUp = comparable[1]!
        routingByKey.set(rowKey(top), {
          status: 'recommended',
          reason: 'higher_verified_pass_rate',
          minVerifiedRuns,
          comparableModels: comparableCount,
          comparedAgainst: toComparisonPeer(runnerUp),
        })
        for (const other of comparable.slice(1)) {
          routingByKey.set(rowKey(other), {
            status: 'runner_up',
            reason: 'higher_verified_pass_rate',
            minVerifiedRuns,
            comparableModels: comparableCount,
            comparedAgainst: toComparisonPeer(top),
          })
        }
      } else {
        const allTopBandCostComplete = topBand.every(
          (candidate) =>
            candidate.costCoverage === 'complete' && isFiniteNonNegative(candidate.avgCostUsd),
        )

        if (!allTopBandCostComplete) {
          for (const candidate of topBand) {
            const peer = topBand.find((other) => other !== candidate)
            routingByKey.set(rowKey(candidate), {
              status: 'tied',
              reason: 'similar_pass_rate_cost_incomplete',
              minVerifiedRuns,
              comparableModels: comparableCount,
              ...(peer ? { comparedAgainst: toComparisonPeer(peer) } : {}),
            })
          }
          for (const other of comparable) {
            if (!topBand.includes(other)) {
              routingByKey.set(rowKey(other), {
                status: 'runner_up',
                reason: 'higher_verified_pass_rate',
                minVerifiedRuns,
                comparableModels: comparableCount,
                comparedAgainst: toComparisonPeer(top),
              })
            }
          }
        } else {
          const byCost = [...topBand].sort((a, b) => {
            const costDiff = (a.avgCostUsd ?? Infinity) - (b.avgCostUsd ?? Infinity)
            if (Math.abs(costDiff) > 1e-9) return costDiff
            return compareByReliability(a, b)
          })
          const cheapest = byCost[0]!
          const secondCheapest = byCost[1]!
          const cheapestCost = cheapest.avgCostUsd ?? 0
          const secondCost = secondCheapest.avgCostUsd ?? 0
          const hasMeaningfulCostLead =
            (cheapest.verifiedPassRate ?? 0) >= minReliabilityFloor &&
            secondCost > 0 &&
            (secondCost - cheapestCost) / secondCost >= costAdvantageRatio

          if (hasMeaningfulCostLead) {
            routingByKey.set(rowKey(cheapest), {
              status: 'recommended',
              reason: 'lower_known_cost_at_similar_pass_rate',
              minVerifiedRuns,
              comparableModels: comparableCount,
              comparedAgainst: toComparisonPeer(secondCheapest),
            })
            for (const other of comparable) {
              if (other === cheapest) continue
              routingByKey.set(rowKey(other), {
                status: 'runner_up',
                reason: topBand.includes(other)
                  ? 'lower_known_cost_at_similar_pass_rate'
                  : 'higher_verified_pass_rate',
                minVerifiedRuns,
                comparableModels: comparableCount,
                comparedAgainst: toComparisonPeer(cheapest),
              })
            }
          } else {
            const tiedBand = byCost.filter((candidate) => {
              const cost = candidate.avgCostUsd ?? 0
              if (candidate === cheapest) return true
              if (cost === 0 && cheapestCost === 0) return true
              return cost > 0 && (cost - cheapestCost) / cost < costAdvantageRatio
            })
            const tiedSet = new Set(tiedBand)
            for (const candidate of tiedBand) {
              const peer = tiedBand.find((other) => other !== candidate)
              routingByKey.set(rowKey(candidate), {
                status: 'tied',
                reason: 'similar_pass_rate_and_cost',
                minVerifiedRuns,
                comparableModels: comparableCount,
                ...(peer ? { comparedAgainst: toComparisonPeer(peer) } : {}),
              })
            }
            for (const other of comparable) {
              if (!tiedSet.has(other)) {
                routingByKey.set(rowKey(other), {
                  status: 'runner_up',
                  reason: topBand.includes(other)
                    ? 'lower_known_cost_at_similar_pass_rate'
                    : 'higher_verified_pass_rate',
                  minVerifiedRuns,
                  comparableModels: comparableCount,
                  comparedAgainst: toComparisonPeer(cheapest),
                })
              }
            }
          }
        }
      }
    }
  } else if (comparableCount === 1) {
    const only = comparable[0]!
    routingByKey.set(rowKey(only), {
      status: 'single_model',
      reason: 'need_two_comparable_models',
      minVerifiedRuns,
      comparableModels: 1,
    })
  }

  return rows
    .map((row): ModelScorecardRow => {
      if (row.mixedModels) {
        return {
          ...row,
          routing: {
            status: 'excluded_mixed',
            reason: 'mixed_models',
            minVerifiedRuns,
            comparableModels: comparableCount,
          },
        }
      }
      const existing = routingByKey.get(rowKey(row))
      if (existing) {
        return { ...row, routing: existing }
      }
      return {
        ...row,
        routing: {
          status: 'insufficient_sample',
          reason: 'below_minimum_sample',
          minVerifiedRuns,
          comparableModels: comparableCount,
        },
      }
    })
    .sort((a, b) => {
      const rankDiff = routingRank(a.routing?.status) - routingRank(b.routing?.status)
      if (rankDiff !== 0) return rankDiff
      if (a.routing?.status === 'tied' || a.routing?.status === 'runner_up') {
        return compareByReliability(a, b)
      }
      const verifiedDiff = (b.verifiedRuns ?? 0) - (a.verifiedRuns ?? 0)
      if (verifiedDiff !== 0) return verifiedDiff
      const runsDiff = b.runs - a.runs
      if (runsDiff !== 0) return runsDiff
      return compareIdentity(a, b)
    })
}

/**
 * Personal Model Routing Scorecard (#11 / #18):
 * Aggregates real SQLite `usage_records` and exact-revision `revision_checks` outcomes,
 * scoped by project (`repositoryId`) or computer-wide, and computes advisory routing
 * recommendations without mutating user model choices or exposing private text.
 */
export function buildModelScorecard(s: Services, repositoryId?: string): ModelScorecardRow[] {
  const normalizedRepoId = repositoryId?.trim() || undefined
  const scope: ModelScorecardScope = normalizedRepoId ? 'project' : 'computer'

  let tasks: ReturnType<Services['store']['get']>['tasks'] = []
  try {
    tasks = s.store?.get?.().tasks ?? []
  } catch {
    tasks = []
  }

  const exampleTaskIds = new Set<string>()
  const scopedTaskIds = new Set<string>()
  for (const task of tasks) {
    if (task.example) {
      exampleTaskIds.add(task.id)
      continue
    }
    if (normalizedRepoId && task.repositoryId === normalizedRepoId) {
      scopedTaskIds.add(task.id)
    }
  }

  if (normalizedRepoId && scopedTaskIds.size === 0) {
    return []
  }

  let rawRows: StoredUsageRow[] = []
  try {
    rawRows = s.db
      .prepare<[], StoredUsageRow>(
        'SELECT id, started_at, value FROM usage_records ORDER BY started_at ASC, id ASC',
      )
      .all()
  } catch {
    return []
  }

  const entries: ParsedUsageEntry[] = []
  const dovoTaskIds = new Set<string>()

  for (const rawRow of rawRows) {
    const entry = parseUsageEntry(rawRow)
    if (!entry) continue
    if (!entry.external && exampleTaskIds.has(entry.taskId)) continue
    if (normalizedRepoId) {
      if (entry.external || !scopedTaskIds.has(entry.taskId)) continue
    }
    entries.push(entry)
    if (!entry.external && entry.taskId) dovoTaskIds.add(entry.taskId)
  }

  if (!entries.length) return []

  const relevantTaskIds = [...dovoTaskIds]
  const checkpoints = loadTurnCheckpoints(s, relevantTaskIds)
  const { byTaskRevision: checksByTaskRevision } = loadRevisionChecks(s, relevantTaskIds)
  const claimedRevisions = new Set<string>()

  const buckets = new Map<string, ModelAccumulator>()

  for (const entry of entries) {
    const { provider, model, mixedModels } = resolveModelIdentity(entry.turn)
    const bucketKey = `${provider}\0${model}\0${mixedModels ? '1' : '0'}`
    let bucket = buckets.get(bucketKey)
    if (!bucket) {
      bucket = {
        provider,
        model,
        mixedModels,
        runs: 0,
        completedRuns: 0,
        failedRuns: 0,
        cancelledRuns: 0,
        verifiedPassedRuns: 0,
        verifiedFailedRuns: 0,
        unverifiedRuns: 0,
        tokenRuns: 0,
        totalTokens: 0,
        pricedRuns: 0,
        unpricedRuns: 0,
        knownCostUsd: 0,
      }
      buckets.set(bucketKey, bucket)
    }

    bucket.runs += 1
    if (entry.turn.status === 'completed') bucket.completedRuns += 1
    else if (entry.turn.status === 'failed') bucket.failedRuns += 1
    else if (entry.turn.status === 'cancelled') bucket.cancelledRuns += 1

    const verification = attributeTurnVerification(
      entry,
      checkpoints,
      checksByTaskRevision,
      claimedRevisions,
    )
    if (verification === 'passed') bucket.verifiedPassedRuns += 1
    else if (verification === 'failed') bucket.verifiedFailedRuns += 1
    else bucket.unverifiedRuns += 1

    const tokens = resolveTurnTokens(entry.turn)
    if (tokens !== undefined) {
      bucket.tokenRuns += 1
      bucket.totalTokens += tokens
    }

    const costUsd = resolveTurnCostUsd(s, entry, mixedModels)
    if (costUsd !== undefined) {
      bucket.pricedRuns += 1
      bucket.knownCostUsd += costUsd
    } else {
      bucket.unpricedRuns += 1
    }
  }

  const rows: ModelScorecardRow[] = [...buckets.values()].map((bucket) => {
    const verifiedRuns = bucket.verifiedPassedRuns + bucket.verifiedFailedRuns
    const costCoverage: ModelScorecardCostCoverage =
      bucket.pricedRuns === 0
        ? 'missing'
        : bucket.pricedRuns === bucket.runs
          ? 'complete'
          : 'partial'
    return {
      provider: bucket.provider,
      model: bucket.model,
      runs: bucket.runs,
      totalCostUsd: roundUsd(bucket.knownCostUsd),
      avgTokens: bucket.tokenRuns > 0 ? Math.round(bucket.totalTokens / bucket.tokenRuns) : 0,
      scope,
      completedRuns: bucket.completedRuns,
      failedRuns: bucket.failedRuns,
      cancelledRuns: bucket.cancelledRuns,
      verifiedRuns,
      verifiedPassedRuns: bucket.verifiedPassedRuns,
      verifiedFailedRuns: bucket.verifiedFailedRuns,
      unverifiedRuns: bucket.unverifiedRuns,
      ...(verifiedRuns > 0
        ? { verifiedPassRate: roundRate(bucket.verifiedPassedRuns / verifiedRuns) }
        : {}),
      tokenRuns: bucket.tokenRuns,
      pricedRuns: bucket.pricedRuns,
      unpricedRuns: bucket.unpricedRuns,
      ...(bucket.pricedRuns > 0
        ? { avgCostUsd: roundUsd(bucket.knownCostUsd / bucket.pricedRuns, 6) }
        : {}),
      costCoverage,
      ...(bucket.mixedModels ? { mixedModels: true } : {}),
    }
  })

  return evaluateModelRoutingRecommendations(rows).slice(0, MODEL_SCORECARD_LIMIT)
}
