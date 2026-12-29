import { Schema } from 'effect'
import { maxValue, minValue, mutableArray, mutableStruct } from '../shared/schema.js'

const identifier = maxValue(minValue(Schema.String, 1), 300)
export const taskWaitingRequestSchema = mutableStruct({
  taskId: identifier,
  unlink: Schema.optional(
    mutableStruct({
      kind: Schema.Literals(['pull', 'pipeline', 'thread']),
      repositoryId: identifier,
      runtimeId: Schema.optional(identifier),
      target: maxValue(minValue(Schema.String, 1), 2048),
    }),
  ),
})
export const taskWaitingSchema = mutableStruct({
  related: Schema.optional(
    mutableArray(
      mutableStruct({
        label: Schema.String,
        project: Schema.String,
        url: Schema.String,
      }),
    ),
  ),
  dependencies: mutableArray(
    mutableStruct({
      kind: Schema.Literals(['pull', 'pipeline', 'thread']),
      repositoryId: Schema.String,
      runtimeId: Schema.optional(identifier),
      runtimeIdentity: Schema.optional(identifier),
      target: Schema.String,
      label: Schema.String,
      project: Schema.String,
      url: Schema.String,
      status: Schema.String,
      revision: Schema.optional(Schema.String),
      attempt: Schema.optional(Schema.Int.check(Schema.isGreaterThan(0))),
      progress: Schema.optional(
        mutableStruct({
          completed: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
          total: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
          partial: Schema.Boolean,
        }),
      ),
      checkedAt: Schema.String,
      lastSuccessAt: Schema.optional(Schema.String),
      pausedReason: Schema.optional(Schema.String),
      /** Agent work waits for the provider usage limit until this time. Checks continue. */
      heldUntil: Schema.optional(Schema.String),
      error: Schema.optional(Schema.String),
    }),
  ),
})
export type TaskWaiting = typeof taskWaitingSchema.Type
