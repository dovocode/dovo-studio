import { useMemo } from 'react'
import { collectDirectorCrew, type DirectorCrewRefInput } from '@dovo/protocol'
import type { Task } from '@dovo/studio-core'
import { useFleetSources } from '../bots/orchestrator/use-orchestrator'
import {
  canonicalRuntimeIdForSource,
  localCaptainIdentity,
  toCaptainCrewSources,
} from '../captains/captain-actions'
import type { TaskSource } from '../list/task-collection'

/** The Director's threads on every connected computer, with the facts needed to act on them. */
export function useDirectorCrew(task: Task) {
  const { sources, snapshot, connected, activeRuntimeId } = useFleetSources()
  const input = useMemo(
    () => ({
      captainTask: task,
      ...localCaptainIdentity(snapshot, activeRuntimeId, sources),
      localSnapshot: snapshot,
      fleetSources: toCaptainCrewSources(sources),
    }),
    [task, snapshot, activeRuntimeId, sources],
  )
  const roster = useMemo(() => collectDirectorCrew(input), [input])
  const active = sources.find((source) => source.runtimeId === activeRuntimeId)
  return { input, roster, sources, snapshot, connected, activeRuntimeId, active }
}

/** Requests name a computer by its runtime, its saved profile, or both. */
export function ownerSource(
  sources: readonly TaskSource[],
  owner: Pick<DirectorCrewRefInput, 'runtimeId'> & { readonly profileId?: string },
): TaskSource | undefined {
  return (
    sources.find((source) => canonicalRuntimeIdForSource(source) === owner.runtimeId) ??
    sources.find(
      (source) =>
        source.runtimeId === owner.runtimeId ||
        (owner.profileId !== undefined && source.runtimeId === owner.profileId),
    )
  )
}
