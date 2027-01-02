import { Schema } from 'effect'
import { isoDateTime, maxValue, minValue, mutableArray, mutableStruct } from '../shared/schema.js'

const id = maxValue(minValue(Schema.String, 1), 200)
const shortId = maxValue(minValue(Schema.String, 1), 100)
const rulesText = maxValue(Schema.String, 4000)

export const CAPTAIN_MAX_ATTACHED = 50
export const CAPTAIN_MAX_RULES_CHARS = 4000

export const captainWakeModeSchema = Schema.Literals(['manual', 'on-finish'])
export type CaptainWakeMode = Schema.Schema.Type<typeof captainWakeModeSchema>

export const captainCrewRefSchema = mutableStruct({
  runtimeId: id,
  threadId: id,
  addedAt: isoDateTime(Schema.String),
})
export type CaptainCrewRef = Schema.Schema.Type<typeof captainCrewRefSchema>

export const captainCrewRefInputSchema = mutableStruct({
  runtimeId: id,
  threadId: id,
})
export type CaptainCrewRefInput = Schema.Schema.Type<typeof captainCrewRefInputSchema>

/** Runtime-owned coordination posture stored on an ordinary project-capable Task.
 * Once created, demotion toggles `enabled: false` and never removes the `captain` key,
 * preserving rules, attached threads, and backward compatibility with older sync clients. */
export const captainSchema = mutableStruct({
  enabled: Schema.Boolean,
  revision: shortId,
  rules: Schema.optional(rulesText),
  attached: Schema.optional(maxValue(mutableArray(captainCrewRefSchema), CAPTAIN_MAX_ATTACHED)),
  wake: Schema.optional(captainWakeModeSchema),
  briefId: Schema.optional(id),
  missionProgramId: Schema.optional(id),
  updatedAt: isoDateTime(Schema.String),
})
export type CaptainConfig = Schema.Schema.Type<typeof captainSchema>

/** Optional top-level start intent accepted on `/api/tasks/message` alongside `createTask`.
 * Kept out of `threadStartFields` so clients never write runtime-owned `task.captain` directly. */
export const captainStartIntentSchema = mutableStruct({
  enabled: Schema.Literal(true),
  rules: Schema.optional(rulesText),
  wake: Schema.optional(captainWakeModeSchema),
  briefId: Schema.optional(id),
  missionProgramId: Schema.optional(id),
})
export type CaptainStartIntent = Schema.Schema.Type<typeof captainStartIntentSchema>
