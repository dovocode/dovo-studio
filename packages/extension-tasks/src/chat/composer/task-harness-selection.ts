import {
  decode,
  taskHarnessSchema,
  lockedTaskProvider,
  lockedAcpInstallationId,
  providers,
  type Agent,
  type Task,
  type TaskHarness,
} from '@dovo/studio-core'

function checkSelection(
  task: Task,
  agents: readonly Agent[],
  provider: Agent['provider'],
  acpInstallationId?: string,
) {
  if (task.status === 'running') throw new Error('Stop the current turn before changing its model.')
  if (task.archivedAt) throw new Error('Restore this archived thread before changing its agent.')
  const locked = lockedTaskProvider(task, agents)
  if (locked && locked !== provider)
    throw new Error(
      `This conversation uses ${providers[locked].short}. Start a new task to use another provider.`,
    )
  const installationLock = lockedAcpInstallationId(task, agents)
  if (installationLock !== undefined && (acpInstallationId ?? '') !== installationLock)
    throw new Error(
      'This conversation uses another ACP installation. Start a new task to change agents.',
    )
}

export function chooseTaskAgent(task: Task, agents: readonly Agent[], agentId: string): Task {
  const agent = agents.find((entry) => entry.id === agentId)
  if (!agent) throw new Error('This custom agent is no longer available. Choose another agent.')
  checkSelection(task, agents, agent.provider, agent.acpInstallationId)
  if (
    task.agentId === agent.id &&
    task.harnessCustomized &&
    !task.modelSelection &&
    !Object.keys(task.agentOverrides ?? {}).length
  )
    return task
  return {
    ...task,
    agentId: agent.id,
    harness: decode(taskHarnessSchema, agent),
    harnessCustomized: true,
    modelSelection: undefined,
    agentOverrides: undefined,
  }
}

export function changeTaskHarness(
  task: Task,
  agents: readonly Agent[],
  harness: TaskHarness,
  standalone = false,
): Task {
  checkSelection(task, agents, harness.provider, harness.acpInstallationId)
  const agent = task.agentId && agents.find((entry) => entry.id === task.agentId)
  if (!standalone && agent && agent.provider === harness.provider)
    return {
      ...task,
      harness: task.harness ?? null,
      harnessCustomized: true,
      modelSelection: undefined,
      agentOverrides: {
        model: harness.model,
        reasoning: harness.reasoning ?? '',
        permission: harness.permission,
        approvalPolicy: harness.approvalPolicy ?? null,
        sandboxMode: harness.sandboxMode ?? null,
        serviceTier: harness.serviceTier ?? null,
        cyberAccessProgram: harness.cyberAccessProgram ?? null,
        ...(harness.provider === 'acp'
          ? {
              acpInstallationId: harness.acpInstallationId ?? null,
              acpMode: harness.acpMode ?? '',
              acpConfig: harness.acpConfig ?? {},
            }
          : {}),
      },
    }
  return {
    ...task,
    harness,
    modelSelection: undefined,
    harnessCustomized: true,
    agentId: '',
    agentOverrides: undefined,
  }
}
