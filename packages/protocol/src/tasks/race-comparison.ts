import { Schema } from 'effect'
import { maxValue, minValue, mutableArray, mutableStruct, strictStruct } from '../shared/schema.js'

export const raceComparisonRequestSchema = strictStruct({
  raceId: maxValue(minValue(Schema.String, 1), 200),
  action: Schema.Literals(['read', 'run']),
})
const count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
const totals = { passed: count, failed: count }
const checkpoint = { taskId: Schema.String, turnId: Schema.String, revision: Schema.String }
const raceComparisonSchema = mutableStruct({
  checkedAt: Schema.String,
  baseline: mutableStruct({ revision: Schema.String, ...totals }),
  candidates: mutableArray(
    Schema.Union([
      mutableStruct({ ...checkpoint, status: Schema.Literals(['passed', 'failed']), ...totals }),
      mutableStruct({
        ...checkpoint,
        status: Schema.Literals(['changed-inputs', 'different-tests', 'unavailable']),
      }),
    ]),
  ),
})
export const raceComparisonResponseSchema = mutableStruct({
  comparison: Schema.optional(raceComparisonSchema),
})
export type RaceComparison = Schema.Schema.Type<typeof raceComparisonSchema>
