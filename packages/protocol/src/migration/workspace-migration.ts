import { Schema } from 'effect'
import { maxValue, minValue, mutableArray, mutableStruct } from '../shared/schema.js'
import { dovoRepoConfigSchema } from '../scm/repo-config.js'

export const workspaceMigrationSourceSchema = Schema.Literals(['orca', 'conductor'])
export type WorkspaceMigrationSource = Schema.Schema.Type<typeof workspaceMigrationSourceSchema>

export const workspaceMigrationPlanSchema = mutableStruct({
  source: workspaceMigrationSourceSchema,
  sourcePath: maxValue(minValue(Schema.String, 1), 1000),
  sourceFingerprint: maxValue(minValue(Schema.String, 1), 128),
  convertedDovoConfig: Schema.optional(dovoRepoConfigSchema),
  scriptsUntrustedUntilReviewed: Schema.Boolean,
  comesOver: maxValue(mutableArray(maxValue(Schema.String, 400)), 100),
  converted: maxValue(mutableArray(maxValue(Schema.String, 400)), 100),
  staysBehind: maxValue(
    mutableArray(
      mutableStruct({
        path: maxValue(Schema.String, 500),
        reason: maxValue(Schema.String, 300),
      }),
    ),
    200,
  ),
  pausedRoutinesCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
})
export type WorkspaceMigrationPlan = Schema.Schema.Type<typeof workspaceMigrationPlanSchema>
