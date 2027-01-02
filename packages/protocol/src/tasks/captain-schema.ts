import { Schema } from 'effect'
import { isoDateTime, maxValue, minValue, mutableArray, mutableStruct } from '../shared/schema.js'

const id = maxValue(minValue(Schema.String, 1), 200)
const shortId = maxValue(minValue(Schema.String, 1), 100)

export const CAPTAIN_MAX_ATTACHED = 50
export const CAPTAIN_MAX_RULES_CHARS = 4000
export const CAPTAIN_MAX_INSTRUCTIONS_CHARS = 8000
export const CAPTAIN_MAX_DESCRIPTION_CHARS = 500
export const CAPTAIN_MAX_STATUS_CHARS = 60
export const CAPTAIN_MAX_GOAL_TEXT_CHARS = 1500

export const captainWakeModeSchema = Schema.Literals(['manual', 'on-finish'])
export type CaptainWakeMode = Schema.Schema.Type<typeof captainWakeModeSchema>

export const directorExecutionModeSchema = Schema.Literals(['coordinator', 'hybrid'])
export type DirectorExecutionMode = Schema.Schema.Type<typeof directorExecutionModeSchema>

export const directorPresetSchema = Schema.Literals(['feature', 'triage', 'janitor'])
export type DirectorPreset = Schema.Schema.Type<typeof directorPresetSchema>

export const directorCrewLinkModeSchema = Schema.Literals(['watch', 'managed'])
export type DirectorCrewLinkMode = Schema.Schema.Type<typeof directorCrewLinkModeSchema>

export const captainCrewRefSchema = mutableStruct({
  runtimeId: id,
  threadId: id,
  addedAt: isoDateTime(Schema.String),
  /** Links saved before Directors v2 are watch-only. */
  mode: Schema.optional(directorCrewLinkModeSchema),
  claimId: Schema.optional(shortId),
})
export type CaptainCrewRef = Schema.Schema.Type<typeof captainCrewRefSchema>

export const captainCrewRefInputSchema = mutableStruct({
  runtimeId: id,
  threadId: id,
})
export type CaptainCrewRefInput = Schema.Schema.Type<typeof captainCrewRefInputSchema>

export const directorLiveStatusSchema = mutableStruct({
  text: maxValue(minValue(Schema.String, 1), CAPTAIN_MAX_STATUS_CHARS),
  updatedAt: isoDateTime(Schema.String),
})
export type DirectorLiveStatus = Schema.Schema.Type<typeof directorLiveStatusSchema>

export const directorCrewDefaultsSchema = mutableStruct({
  runtimeId: Schema.optional(id),
  agentId: Schema.optional(id),
  provider: Schema.optional(shortId),
  model: Schema.optional(id),
  execution: Schema.optional(Schema.Literals(['main', 'worktree'])),
})
export type DirectorCrewDefaults = Schema.Schema.Type<typeof directorCrewDefaultsSchema>

const directorGoalFields = {
  kind: Schema.Literals(['metric', 'outcome']),
  title: maxValue(minValue(Schema.String, 1), 240),
  status: Schema.Literals(['active', 'paused', 'achieved']),
  baseline: Schema.optional(Schema.Finite),
  current: Schema.optional(Schema.Finite),
  target: Schema.optional(Schema.Finite),
  targetOperator: Schema.optional(Schema.Literals(['gte', 'lte'])),
  unit: Schema.optional(maxValue(Schema.String, 32)),
  guardrail: Schema.optional(maxValue(Schema.String, 400)),
  acceptanceCriteria: Schema.optional(maxValue(Schema.String, CAPTAIN_MAX_GOAL_TEXT_CHARS)),
}
export const directorGoalSchema = mutableStruct({
  ...directorGoalFields,
  updatedAt: isoDateTime(Schema.String),
})
export type DirectorGoal = Schema.Schema.Type<typeof directorGoalSchema>

export const directorGoalInputSchema = mutableStruct({
  ...directorGoalFields,
  updatedAt: Schema.optional(isoDateTime(Schema.String)),
})
export type DirectorGoalInput = Schema.Schema.Type<typeof directorGoalInputSchema>

export const directorAttentionSchema = mutableStruct({
  newsSequence: Schema.Int,
  lastViewedSequence: Schema.optional(Schema.Int),
  lastNewsAt: Schema.optional(isoDateTime(Schema.String)),
  quietThroughSequence: Schema.optional(Schema.Int),
  unanswered: Schema.optional(Schema.Boolean),
})
export type DirectorAttention = Schema.Schema.Type<typeof directorAttentionSchema>

/** A worker can be managed without ever having a Director record of its own. */
export const directorClaimSchema = mutableStruct({
  claimId: shortId,
  generation: Schema.Int,
  directorRuntimeId: id,
  directorTaskId: id,
  directorTitle: Schema.optional(maxValue(Schema.String, 200)),
  claimedAt: isoDateTime(Schema.String),
  pausedByUser: Schema.optional(Schema.Boolean),
})
export type DirectorClaim = Schema.Schema.Type<typeof directorClaimSchema>

const captainSettings = {
  rules: Schema.optional(maxValue(Schema.String, CAPTAIN_MAX_RULES_CHARS)),
  wake: Schema.optional(captainWakeModeSchema),
  briefId: Schema.optional(id),
  missionProgramId: Schema.optional(id),
  description: Schema.optional(maxValue(Schema.String, CAPTAIN_MAX_DESCRIPTION_CHARS)),
  preset: Schema.optional(directorPresetSchema),
  /** Director-only instructions. Crew inherit only the separate rules field. */
  instructions: Schema.optional(maxValue(Schema.String, CAPTAIN_MAX_INSTRUCTIONS_CHARS)),
  executionMode: Schema.optional(directorExecutionModeSchema),
  crewDefaults: Schema.optional(directorCrewDefaultsSchema),
}

/** Runtime-owned coordination posture stored on an ordinary project-capable Task.
 * Once created, demotion toggles `enabled: false` and never removes the `captain` key,
 * preserving rules, attached threads, and backward compatibility with older sync clients. */
export const captainSchema = mutableStruct({
  enabled: Schema.Boolean,
  revision: shortId,
  ...captainSettings,
  attached: Schema.optional(maxValue(mutableArray(captainCrewRefSchema), CAPTAIN_MAX_ATTACHED)),
  status: Schema.optional(directorLiveStatusSchema),
  goal: Schema.optional(directorGoalSchema),
  attention: Schema.optional(directorAttentionSchema),
  updatedAt: isoDateTime(Schema.String),
})
export type CaptainConfig = Schema.Schema.Type<typeof captainSchema>

/** Optional top-level start intent accepted on `/api/tasks/message` alongside `createTask`.
 * Kept out of `threadStartFields` so clients never write runtime-owned `task.captain` directly. */
export const captainStartIntentSchema = mutableStruct({
  enabled: Schema.Literal(true),
  ...captainSettings,
  goal: Schema.optional(directorGoalInputSchema),
})
export type CaptainStartIntent = Schema.Schema.Type<typeof captainStartIntentSchema>
