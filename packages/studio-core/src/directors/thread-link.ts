import {
  directorAttachedRefs,
  directorWorkerClaim,
  sameDirectorCrewRef,
  type DirectorCrewLinkMode,
  type TaskMetadata,
} from '@dovo/protocol'

type LinkedThread = {
  readonly runtimeId: string
  readonly task: Pick<TaskMetadata, 'id' | 'captain' | 'directorClaim'>
}

/**
 * How a Director is linked to a thread. The thread's own claim counts too, because it can arrive
 * before the Director's updated links. Removing a managed link gives the thread back.
 */
export function directorThreadLink(
  director: LinkedThread,
  thread: LinkedThread,
): DirectorCrewLinkMode | undefined {
  const claim = directorWorkerClaim(thread.task)
  if (claim?.directorTaskId === director.task.id && claim.directorRuntimeId === director.runtimeId)
    return 'managed'
  const ref = { runtimeId: thread.runtimeId, threadId: thread.task.id }
  const link = directorAttachedRefs(director.task).find((item) => sameDirectorCrewRef(item, ref))
  return link && (link.mode ?? 'watch')
}
