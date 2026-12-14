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
  pending: Schema.optional(Schema.Literal(true)),
  comparison: Schema.optional(raceComparisonSchema),
})
export type RaceComparison = Schema.Schema.Type<typeof raceComparisonSchema>

/** Only recommend a review order when one candidate fixes the failing baseline
 * and every other candidate actually ran the same suite and failed. */
export function firstRaceCandidateToReview({ baseline, candidates }: RaceComparison) {
  const count = baseline.passed + baseline.failed
  if (
    !baseline.failed ||
    candidates.length < 2 ||
    new Set(candidates.map((c) => c.taskId)).size !== candidates.length
  )
    return
  const passing = candidates.filter((c) => c.status === 'passed')
  if (
    passing.length !== 1 ||
    !candidates.every(
      (c) =>
        (c.status === 'passed' || c.status === 'failed') &&
        c.passed + c.failed === count &&
        (c.status === 'passed' ? c.failed === 0 : c.failed > 0),
    )
  )
    return
  return passing[0]?.taskId
}
