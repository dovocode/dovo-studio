import {
  projectMachineGroups,
  runtimeResourceKey,
  type NestedThread,
  type RuntimeOverview,
} from '@dovo/protocol'

/**
 * The project a list is filtered by, with its copy on each computer. Threads and Workspace share
 * this rule, so one project key selects the same rows on both screens.
 */
export function projectFilterState(overviews: readonly RuntimeOverview[], project: string) {
  const groups = projectMachineGroups(
    overviews.flatMap((entry) =>
      (entry.snapshot?.workspace.repositories ?? []).map((repository) => ({
        repository,
        runtimeId: entry.profile.id,
      })),
    ),
  )
  const group = groups.find((group) => group.key === project)
  const entries = group?.entries ?? []
  return {
    /** Every project on these computers, for lists that group by project. */
    groups,
    /** False while no known computer lists the project, for example after its computer is unpaired. */
    exists: !!group,
    entries,
    /** One `runtimeResourceKey(runtimeId, repositoryId)` for each copy. */
    members: new Set(
      entries.map(({ runtimeId, repository }) => runtimeResourceKey(runtimeId, repository.id)),
    ),
  }
}

/** A nested thread can run on a computer that this device has no project list for. */
export function projectHasNestedThread(
  members: ReadonlySet<string>,
  project: string,
  child: NestedThread,
) {
  return (
    (!!child.runtimeId &&
      !!child.repositoryId &&
      members.has(runtimeResourceKey(child.runtimeId, child.repositoryId))) ||
    (!!child.projectIdentity && project === child.projectIdentity) ||
    (project === 'scratch' && child.projectKind === 'scratch')
  )
}
