import {
  isDirector,
  sameDirectorCrewRef,
  type DirectorClaim,
  type DirectorClaimItemResult,
  type DirectorClaimRequest,
  type DirectorCrewRefInput,
  type TaskMetadata,
} from '@dovo/protocol'
import type { DirectorText } from './copy'

export type MoveDirector = { readonly runtimeId: string; readonly taskId: string }

export type MoveCandidate = {
  readonly runtimeId: string
  readonly computerName: string
  readonly online: boolean
  readonly takeoverSupported: boolean
  readonly task: Pick<
    TaskMetadata,
    | 'id'
    | 'title'
    | 'captain'
    | 'bot'
    | 'botJob'
    | 'replica'
    | 'archived'
    | 'archivedAt'
    | 'delegation'
    | 'spawnParent'
    | 'example'
    | 'directorClaim'
  > & { readonly latestTurnId?: string }
}

export type MoveBlock =
  | 'self'
  | 'director'
  | 'bot'
  | 'replica'
  | 'archived'
  | 'child'
  | 'example'
  | 'managed'
  | 'offline'
  | 'update'

const refOf = (candidate: MoveCandidate): DirectorCrewRefInput => ({
  runtimeId: candidate.runtimeId,
  threadId: candidate.task.id,
})

const ownedBy = (claim: DirectorClaim | undefined, director: MoveDirector) =>
  claim?.directorTaskId === director.taskId && claim.directorRuntimeId === director.runtimeId

/** The runtime checks the same rules. Checking here lets the menu explain a blocked thread. */
export function directorMoveBlock(
  director: MoveDirector,
  candidate: MoveCandidate,
): MoveBlock | undefined {
  const { task } = candidate
  if (task.id === director.taskId && candidate.runtimeId === director.runtimeId) return 'self'
  if (isDirector(task)) return 'director'
  if (task.bot || task.botJob) return 'bot'
  if (task.replica) return 'replica'
  if (task.archived || task.archivedAt) return 'archived'
  if (task.delegation || task.spawnParent) return 'child'
  if (task.example) return 'example'
  if (ownedBy(task.directorClaim, director) && !task.directorClaim?.pausedByUser) return 'managed'
  if (!candidate.online) return 'offline'
  return candidate.takeoverSupported ? undefined : 'update'
}

export function directorMoveBlockText(
  block: MoveBlock,
  computerName: string,
  uiText: DirectorText,
): string {
  switch (block) {
    case 'self':
      return uiText('A Director cannot run itself')
    case 'director':
      return uiText('This thread is already a Director')
    case 'bot':
      return uiText('Bots cannot move to a Director')
    case 'replica':
      return uiText('Open this thread on its own computer first')
    case 'archived':
      return uiText('Restore this thread first')
    case 'child':
      return uiText('Another thread already runs this one')
    case 'example':
      return uiText('Example threads cannot move to a Director')
    case 'managed':
      return uiText('This Director already runs this thread')
    case 'offline':
      return uiText('{value0} is offline', { value0: computerName })
    case 'update':
      return uiText('Update {value0} to move this thread', { value0: computerName })
  }
}

export type DirectorMovePlan = {
  readonly targets: readonly MoveCandidate[]
  readonly blocked: readonly { readonly candidate: MoveCandidate; readonly block: MoveBlock }[]
  /** These belong to another Director now, so moving them needs a clear confirmation. */
  readonly transfers: readonly MoveCandidate[]
}

export function planDirectorMove(
  director: MoveDirector,
  candidates: readonly MoveCandidate[],
): DirectorMovePlan {
  const checked = candidates.map((candidate) => ({
    candidate,
    block: directorMoveBlock(director, candidate),
  }))
  const targets = checked.flatMap(({ candidate, block }) => (block ? [] : [candidate]))
  return {
    targets,
    blocked: checked.flatMap(({ candidate, block }) => (block ? [{ candidate, block }] : [])),
    transfers: targets.filter(
      ({ task }) => task.directorClaim && !ownedBy(task.directorClaim, director),
    ),
  }
}

/** What "Move the rest of the group too?" would add after one thread has moved. */
export function planGroupMove(
  director: MoveDirector,
  moved: readonly MoveCandidate[],
  group: readonly MoveCandidate[],
): DirectorMovePlan {
  return planDirectorMove(
    director,
    group.filter(
      (candidate) => !moved.some((item) => sameDirectorCrewRef(refOf(item), refOf(candidate))),
    ),
  )
}

/** `forceTransfer` covers a whole request, so only threads the user agreed to take over share it. */
export function directorClaimRequests(
  taskId: string,
  targets: readonly MoveCandidate[],
  confirmed: readonly MoveCandidate[],
): readonly DirectorClaimRequest[] {
  const request = (batch: readonly MoveCandidate[], forceTransfer: boolean) =>
    batch.length ? [{ taskId, targets: batch.map(refOf), forceTransfer }] : []
  return [
    ...request(
      targets.filter((target) => !confirmed.includes(target)),
      false,
    ),
    ...request(
      targets.filter((target) => confirmed.includes(target)),
      true,
    ),
  ]
}

export type DirectorMoveRecord = {
  readonly ref: DirectorCrewRefInput
  readonly claimId: string
  readonly latestTurnId?: string
  readonly previousClaim?: DirectorClaim
  readonly wasWatched: boolean
}

/** Only threads the runtime accepted can be undone. */
export function recordDirectorMove(
  targets: readonly MoveCandidate[],
  results: readonly DirectorClaimItemResult[],
  watched: readonly DirectorCrewRefInput[],
): readonly DirectorMoveRecord[] {
  return results.flatMap((result): DirectorMoveRecord[] => {
    if (!result.ok) return []
    const ref = { runtimeId: result.runtimeId, threadId: result.threadId }
    const target = targets.find((candidate) => sameDirectorCrewRef(refOf(candidate), ref))
    return [
      {
        ref,
        claimId: result.claimId,
        latestTurnId: target?.task.latestTurnId,
        previousClaim: target?.task.directorClaim,
        wasWatched: watched.some((item) => sameDirectorCrewRef(item, ref)),
      },
    ]
  })
}

/**
 * Undo gives a thread back only while nothing else has happened to it. A new turn or another
 * claim means someone relies on the move, so that thread stays and the count is reported.
 */
export function planDirectorMoveUndo(
  records: readonly DirectorMoveRecord[],
  current: readonly MoveCandidate[],
): { readonly undo: readonly DirectorMoveRecord[]; readonly skipped: number } {
  const undo = records.filter((record) => {
    const now = current.find((candidate) => sameDirectorCrewRef(refOf(candidate), record.ref))
    return (
      now?.online === true &&
      now.task.directorClaim?.claimId === record.claimId &&
      now.task.latestTurnId === record.latestTurnId
    )
  })
  return { undo, skipped: records.length - undo.length }
}
