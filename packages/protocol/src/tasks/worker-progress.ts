import { Schema } from 'effect'
import { maxValue, minValue, mutableStruct } from '../shared/schema.js'

const id = maxValue(minValue(Schema.String, 1), 200)

/** A worker is a Studio thread on this or a paired computer, or an agent inside the provider. */
export const workerProgressRequestSchema = mutableStruct({
  taskId: id,
  worker: Schema.Union([
    mutableStruct({ kind: Schema.Literal('thread'), runtimeId: Schema.optional(id), threadId: id }),
    mutableStruct({ kind: Schema.Literal('native'), agentId: maxValue(Schema.String, 500) }),
  ]),
})
export type WorkerProgressRequest = typeof workerProgressRequestSchema.Type

export const threadProgressSchema = mutableStruct({
  activity: Schema.optional(maxValue(Schema.String, 500)),
  lastActivityAt: Schema.optional(Schema.String),
})

export const workerProgressSchema = mutableStruct({
  ...threadProgressSchema.fields,
  status: Schema.String,
  running: Schema.Boolean,
  /** When the owning computer last confirmed this state. */
  confirmedAt: Schema.optional(Schema.String),
  offline: Schema.Boolean,
  computerName: Schema.optional(Schema.String),
})
export type WorkerProgress = typeof workerProgressSchema.Type

export const QUIET_WORKER_MS = 5 * 60_000

/** A follow-up costs a model turn, so offer it only when a check cannot explain the silence. */
export const workerNeedsFollowUp = (progress: WorkerProgress, now: number) =>
  progress.running &&
  !progress.offline &&
  !!progress.lastActivityAt &&
  now - Date.parse(progress.lastActivityAt) >= QUIET_WORKER_MS
