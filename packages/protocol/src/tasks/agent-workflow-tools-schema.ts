import { Schema } from 'effect'
import { maxValue, minValue, mutableArray, strictStruct } from '../shared/schema.js'
import { modelRaceCompetitorSchema } from './model-race.js'

const id = maxValue(minValue(Schema.String, 1), 200)

export const modelRaceToolInputSchema = strictStruct({
  action: Schema.Literals(['start', 'status', 'pick']),
  requestId: Schema.optional(id),
  repositoryId: Schema.optional(id),
  title: Schema.optional(maxValue(minValue(Schema.String, 1), 160)),
  prompt: Schema.optional(maxValue(minValue(Schema.String, 1), 32000)),
  competitors: Schema.optional(
    mutableArray(modelRaceCompetitorSchema).pipe(
      Schema.check(Schema.isMinLength(2)),
      Schema.check(Schema.isMaxLength(4)),
    ),
  ),
  taskIds: Schema.optional(mutableArray(id).pipe(Schema.check(Schema.isMaxLength(10)))),
  winnerId: Schema.optional(id),
  loserIds: Schema.optional(mutableArray(id).pipe(Schema.check(Schema.isMaxLength(10)))),
})
export type ModelRaceToolInput = Schema.Schema.Type<typeof modelRaceToolInputSchema>

export const diffHunksToolInputSchema = strictStruct({
  action: Schema.Literals(['list', 'discard']),
  path: maxValue(minValue(Schema.String, 1), 2000),
  hunkIndex: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isGreaterThanOrEqualTo(0)),
    ),
  ),
})
export type DiffHunksToolInput = Schema.Schema.Type<typeof diffHunksToolInputSchema>

export const secondModelReviewToolInputSchema = strictStruct({
  action: Schema.Literals(['read', 'start']),
  requestId: Schema.optional(id),
  agentId: Schema.optional(id),
  scope: Schema.optional(Schema.Literals(['working', 'branch'])),
})
export type SecondModelReviewToolInput = Schema.Schema.Type<typeof secondModelReviewToolInputSchema>

export const recallContextToolInputSchema = strictStruct({
  query: Schema.optional(maxValue(Schema.String, 500)),
  limit: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 1, maximum: 20 })),
    ),
  ),
})
export type RecallContextToolInput = Schema.Schema.Type<typeof recallContextToolInputSchema>

export const checkpointRewindToolInputSchema = strictStruct({
  action: Schema.Literals(['list', 'rewind']),
  turnId: Schema.optional(id),
  dryRun: Schema.optional(Schema.Boolean),
  includeLinked: Schema.optional(Schema.Boolean),
})
export type CheckpointRewindToolInput = Schema.Schema.Type<typeof checkpointRewindToolInputSchema>

export const livePreviewToolInputSchema = strictStruct({
  action: Schema.Literals(['list']),
})
export type LivePreviewToolInput = Schema.Schema.Type<typeof livePreviewToolInputSchema>

export const checkFileCollisionsToolInputSchema = strictStruct({})
export const analyzeBlastRadiusToolInputSchema = strictStruct({})
export const dailyDigestToolInputSchema = strictStruct({
  windowHours: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 1, maximum: 168 })),
    ),
  ),
})
export const exportSessionBriefToolInputSchema = strictStruct({})
export const linkedPrPlanToolInputSchema = strictStruct({})
export const proposeProjectRuleToolInputSchema = strictStruct({
  file: Schema.Literals(['AGENTS.md', 'CLAUDE.md']),
  rule: maxValue(minValue(Schema.String, 4), 1000),
  rationale: maxValue(minValue(Schema.String, 4), 1000),
})
export const envDoctorToolInputSchema = strictStruct({})
export const visualDiffToolInputSchema = strictStruct({
  beforePath: maxValue(minValue(Schema.String, 1), 2000),
  afterPath: maxValue(minValue(Schema.String, 1), 2000),
})
