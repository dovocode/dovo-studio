import type { RuntimeSnapshot } from '../runtime/connection/runtime.js'
import type { TaskMetadata } from './task-summary.js'
import { hasCaptainRecord, isCaptain, type CaptainConfig, type DirectorClaim } from './captains.js'

// Both names refer to the same wire schemas and selectors, including the task.captain key.
export * from './captains.js'
export {
  CAPTAIN_MAX_ATTACHED as DIRECTOR_MAX_ATTACHED,
  CAPTAIN_MAX_DESCRIPTION_CHARS as DIRECTOR_MAX_DESCRIPTION_CHARS,
  CAPTAIN_MAX_GOAL_TEXT_CHARS as DIRECTOR_MAX_GOAL_TEXT_CHARS,
  CAPTAIN_MAX_INSTRUCTIONS_CHARS as DIRECTOR_MAX_INSTRUCTIONS_CHARS,
  CAPTAIN_MAX_RULES_CHARS as DIRECTOR_MAX_RULES_CHARS,
  CAPTAIN_MAX_STATUS_CHARS as DIRECTOR_MAX_STATUS_CHARS,
  captainSchema as directorSchema,
  captainStartIntentSchema as directorStartIntentSchema,
  captainWakeModeSchema as directorWakeModeSchema,
  captainCrewRefSchema as directorCrewRefSchema,
  captainCrewRefInputSchema as directorCrewRefInputSchema,
  captainSetRequestSchema as directorSetRequestSchema,
  captainCrewRequestSchema as directorCrewRequestSchema,
  captainWakeRequestSchema as directorWakeRequestSchema,
  captainMigrateBotRequestSchema as directorMigrateBotRequestSchema,
  captainPeerGrantRequestSchema as directorPeerGrantRequestSchema,
  captainResultSchema as directorResultSchema,
  captainWakeResultSchema as directorWakeResultSchema,
  captainMigrateBotResultSchema as directorMigrateBotResultSchema,
  captainPeerGrantResultSchema as directorPeerGrantResultSchema,
  isCaptain as isDirector,
  hasCaptainRecord as hasDirectorRecord,
  captainAttachedRefs as directorAttachedRefs,
  sameCaptainCrewRef as sameDirectorCrewRef,
  captainCrewMembers as collectDirectorCrew,
  captainCrewDecisions as collectDirectorDecisions,
  formatCaptainOfflineReason as formatDirectorOfflineReason,
  type CaptainConfig as DirectorConfig,
  type CaptainStartIntent as DirectorStartIntent,
  type CaptainWakeMode as DirectorWakeMode,
  type CaptainCrewRef as DirectorCrewRef,
  type CaptainCrewRefInput as DirectorCrewRefInput,
  type CaptainSetRequest as DirectorSetRequest,
  type CaptainCrewRequest as DirectorCrewRequest,
  type CaptainWakeRequest as DirectorWakeRequest,
  type CaptainMigrateBotRequest as DirectorMigrateBotRequest,
  type CaptainPeerGrantRequest as DirectorPeerGrantRequest,
  type CaptainResult as DirectorResult,
  type CaptainWakeResult as DirectorWakeResult,
  type CaptainMigrateBotResult as DirectorMigrateBotResult,
  type CaptainPeerGrantResult as DirectorPeerGrantResult,
  type CaptainMemberPhase as DirectorMemberPhase,
  type CaptainCrewMember as DirectorCrewMember,
  type CaptainCrewCounts as DirectorCrewCounts,
  type CaptainCrewDecisionKind as DirectorCrewDecisionKind,
  type CaptainCrewDecision as DirectorCrewDecision,
  type CaptainTaskLike as DirectorTaskLike,
} from './captains.js'

type DirectorCapabilities =
  | Pick<
      RuntimeSnapshot,
      | 'captainsSupported'
      | 'captainAttachSupported'
      | 'directorV2Supported'
      | 'directorTakeoverSupported'
    >
  | null
  | undefined

export function directorsSupported(snapshot: DirectorCapabilities): boolean {
  return snapshot?.captainsSupported === true
}

export function directorWatchingSupported(snapshot: DirectorCapabilities): boolean {
  return snapshot?.captainAttachSupported === true
}

export function directorV2Supported(snapshot: DirectorCapabilities): boolean {
  return snapshot?.directorV2Supported === true
}

export function directorTakeoverSupported(snapshot: DirectorCapabilities): boolean {
  return snapshot?.directorTakeoverSupported === true
}

type DirectorTask = Pick<TaskMetadata, 'captain' | 'bot'> | null | undefined

/** Settings remain available after demotion so a user can restore the Director. */
export function directorConfig(task: DirectorTask): CaptainConfig | undefined {
  return hasCaptainRecord(task) ? task?.captain : undefined
}

function activeAttention(task: DirectorTask) {
  return isCaptain(task) ? task?.captain?.attention : undefined
}

export function directorHasUnreadNews(task: DirectorTask): boolean {
  const attention = activeAttention(task)
  return !!attention && attention.newsSequence > (attention.lastViewedSequence ?? 0)
}

export function directorIsQuiet(task: DirectorTask): boolean {
  const attention = activeAttention(task)
  return (
    attention?.quietThroughSequence !== undefined &&
    attention.newsSequence <= attention.quietThroughSequence
  )
}

export function directorNeedsUser(task: DirectorTask): boolean {
  return activeAttention(task)?.unanswered === true
}

export function directorWorkerClaim(
  task: Pick<TaskMetadata, 'directorClaim'> | null | undefined,
): DirectorClaim | undefined {
  return task?.directorClaim
}
