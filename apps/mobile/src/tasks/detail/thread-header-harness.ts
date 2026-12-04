import {
  acpHarnessName,
  harnessIconProvider,
  providerDisplayName,
  resolveScopedAgents,
  resolveTaskAgent,
  type HarnessIconProvider,
  type RuntimeSnapshot,
  type Task,
} from '@dovo/protocol'

export function threadHeaderHarness(
  task: Task,
  snapshot: RuntimeSnapshot | null,
):
  | {
      provider: NonNullable<Task['harness']>['provider']
      iconProvider: HarnessIconProvider
      name: string
    }
  | undefined {
  const repository = snapshot?.workspace.repositories.find((item) => item.id === task.repositoryId)
  const agent = resolveTaskAgent(
    task,
    resolveScopedAgents(
      snapshot?.defaults,
      task.bot ? undefined : repository,
      snapshot?.workspace.agents ?? [],
    ),
  )
  const provider = task.harnessHandoff?.provider ?? task.turns?.at(-1)?.provider ?? agent?.provider
  if (!provider) return
  const name =
    (agent?.provider === provider && acpHarnessName(agent, snapshot?.acpInstallations ?? [])) ||
    providerDisplayName(provider)
  const iconProvider: HarnessIconProvider =
    agent?.provider === provider ? harnessIconProvider(agent) : provider
  return { provider, iconProvider, name }
}
