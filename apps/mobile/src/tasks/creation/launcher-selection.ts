import {
  launcherDefaultAgent,
  resolveScopedAgents,
  type LauncherAgent,
  type Repository,
  type RuntimeSnapshot,
} from '@dovo/protocol'

/** A chosen project that is gone stays unselected. Starting elsewhere is the user's decision. */
export function launcherRepository(repositories: readonly Repository[], chosenId: string) {
  return chosenId
    ? repositories.find((repository) => repository.id === chosenId)
    : (repositories.find((repository) => repository.kind === 'scratch') ?? repositories[0])
}

/** Live defaults apply until the user chooses, and again once that choice no longer exists. */
export function launcherSelection(
  snapshot: RuntimeSnapshot,
  repository: Repository,
  autoProject: boolean,
  chosen?: LauncherAgent,
) {
  const agentExists =
    !chosen?.agentId ||
    resolveScopedAgents(snapshot.defaults, repository, snapshot.workspace.agents).some(
      (agent) => agent.id === chosen.agentId,
    )
  const installationExists =
    !chosen?.acpInstallationId ||
    !snapshot.acpInstallations ||
    snapshot.acpInstallations.some((item) => item.id === chosen.acpInstallationId)
  return chosen && agentExists && installationExists
    ? chosen
    : launcherDefaultAgent(snapshot, repository, autoProject)
}
