import { decode } from '@dovo/protocol'
import {
  builtInAgentDefinition,
  harnessIconProvider,
  isAntigravityAcp,
  isAntigravityHarness,
  modelDisplayName,
  providerSchema,
  acpHarnessChoiceId,
  acpHarnessName,
  acpInstallationHarness,
  acpInstallationLabel,
  canChangeTaskProvider,
  defaultTaskHarness,
  changeAgentProvider,
  lockedTaskProvider,
  lockedAcpInstallationId,
  resolveTaskAgent,
  taskHarnessSchema,
  type Agent,
  type AcpInstallation,
  type HarnessIconProvider,
  type Task,
  type RuntimeDefaults,
} from '@dovo/protocol'
export const harnessNames: Record<Agent['provider'], string> = {
  codex: 'Codex',
  pi: 'Pi',
  claude: 'Claude',
  vibe: 'Vibe',
  opencode: 'OpenCode',
  hermes: 'Hermes',
  copilot: 'Copilot',
  grok: 'Grok',
  muse: 'Muse',
  cursor: 'Cursor',
  acp: 'ACP',
}
/** Picker-only view for an explicit handoff. Never save this task to the workspace. */
export function harnessHandoffSelectionTask(task: Task, agent: Agent): Task {
  return {
    ...task,
    status: 'draft',
    agentId: '',
    agentOverrides: undefined,
    harness: decode(taskHarnessSchema, agent),
    modelSelection: undefined,
    providerLock: undefined,
    harnessHandoff: undefined,
    checkoutLocked: undefined,
    messages: [],
    turns: undefined,
    queue: undefined,
    consumedMessageIds: undefined,
    sessionId: undefined,
  }
}
export function taskHarnessChoices(
  task: Task,
  agents: Agent[],
  installations: readonly AcpInstallation[] = [],
  preferences: RuntimeDefaults['modelPreferences'] = {},
  available?: ReadonlySet<string>,
  retainCurrent = false,
) {
  const unlocked = canChangeTaskProvider(task)
  const provider = lockedTaskProvider(task, agents)
  const installationId = lockedAcpInstallationId(task, agents)
  const currentSelection = taskHarnessSelection(task)
  const directAntigravity =
    currentSelection === 'harness:acp' && isAntigravityHarness(resolveTaskAgent(task, agents))
  return [
    ...providerSchema.literals.map((provider) => {
      const antigravity = provider === 'acp' && directAntigravity
      return {
        id: `harness:${provider}`,
        name: antigravity ? 'Antigravity' : harnessNames[provider],
        provider,
        iconProvider: (antigravity ? 'antigravity' : provider) as HarnessIconProvider,
      }
    }),
    ...installations.map((installation) => ({
      id: acpHarnessChoiceId(installation.id),
      name: acpInstallationLabel(installation),
      provider: 'acp' as const,
      iconProvider: (isAntigravityAcp(installation.id, '', [])
        ? 'antigravity'
        : 'acp') as HarnessIconProvider,
    })),
    ...agents.map((agent) => {
      const label = acpHarnessName(agent, installations) ?? harnessNames[agent.provider]
      return {
        id: `agent:${agent.id}`,
        name: agent.name === label ? agent.name : `${agent.name} · ${label}`,
        provider: agent.provider,
        iconProvider: harnessIconProvider(agent),
      }
    }),
  ]
    .filter((choice) => {
      // Discovery gates switching harnesses, not editing the task's existing configuration.
      if (
        available &&
        !available.has(choice.id) &&
        !(retainCurrent && choice.id === currentSelection)
      )
        return false
      if (unlocked) return true
      if (choice.provider !== provider) return false
      if (installationId === undefined) return true
      if (choice.id === 'harness:acp') return installationId === ''
      if (choice.id.startsWith('acp:')) return choice.id === acpHarnessChoiceId(installationId)
      const agent = agents.find((entry) => choice.id === `agent:${entry.id}`)
      return (agent?.acpInstallationId ?? '') === installationId
    })
    .sort(
      (a, b) =>
        Number(preferences[b.id]?.favorite ?? false) - Number(preferences[a.id]?.favorite ?? false),
    )
}
export function taskHarnessSelection(task: Task) {
  if (task.agentId) return `agent:${task.agentId}`
  return task.harness
    ? task.harness.provider === 'acp' && task.harness.acpInstallationId
      ? acpHarnessChoiceId(task.harness.acpInstallationId)
      : `harness:${task.harness.provider}`
    : `agent:${task.agentId}`
}
export function selectedTaskHarness(
  task: Task,
  agents: Agent[],
  selection: string,
  installations: readonly AcpInstallation[] = [],
) {
  const choice = taskHarnessChoices(task, agents, installations).find(
    (choice) => choice.id === selection,
  )
  if (!choice) return undefined
  // Re-selecting the current entry must retain its task-specific model and access settings.
  if (selection === taskHarnessSelection(task)) return resolveTaskAgent(task, agents)
  const current = resolveTaskAgent(task, agents)
  const next = current
    ? changeAgentProvider(current, choice.provider)
    : { ...defaultTaskHarness(choice.provider), id: 'task', name: harnessNames[choice.provider] }
  const installation = installations.find((item) => acpHarnessChoiceId(item.id) === selection)
  if (installation)
    return {
      ...acpInstallationHarness(installation, next.permission),
      approvalPolicy: next.approvalPolicy,
      sandboxMode: next.sandboxMode,
      id: 'task',
      name: installation.name,
    }
  return selection.startsWith('agent:')
    ? agents.find((agent) => agent.id === selection.slice(6))
    : {
        ...defaultTaskHarness(choice.provider),
        permission: next.permission,
        ...(next.approvalPolicy ? { approvalPolicy: next.approvalPolicy } : {}),
        ...(next.sandboxMode ? { sandboxMode: next.sandboxMode } : {}),
        id: 'task',
        name: harnessNames[choice.provider],
      }
}
export function taskHarnessChanges(task: Task, selection: string, agent: Agent) {
  const custom = selection.startsWith('agent:')
  return {
    ...(task.modelSelection
      ? { modelSelection: { before: task.modelSelection, after: null } }
      : {}),
    agentId: {
      before: task.agentId,
      after: custom ? selection.slice(6) : '',
    },
    harness: {
      before: task.harness ?? null,
      after: decode(taskHarnessSchema, agent),
    },
    harnessCustomized: { before: task.harnessCustomized ?? null, after: true },
    // An empty override also works on older runtimes that reject null before patching.
    agentOverrides: {
      before: task.agentOverrides ?? null,
      after: custom
        ? {
            model: agent.model,
            reasoning: agent.reasoning,
            permission: agent.permission,
            approvalPolicy: agent.approvalPolicy ?? null,
            sandboxMode: agent.sandboxMode ?? null,
            serviceTier: agent.serviceTier ?? null,
            cyberAccessProgram: agent.cyberAccessProgram ?? null,
            ...(agent.provider === 'acp'
              ? {
                  acpInstallationId: agent.acpInstallationId ?? null,
                  acpMode: agent.acpMode ?? '',
                  acpConfig: agent.acpConfig ?? {},
                }
              : {}),
          }
        : {},
    },
  }
}
export function taskHarnessLabel(
  task: Task,
  agent: Agent | undefined,
  installations: readonly AcpInstallation[] = [],
  modelName?: string,
  harnessName?: string,
) {
  if (task.modelSelection)
    return { inherit: 'Inherit', auto: 'Tune', smart: 'Maestro' }[task.modelSelection]
  if (!agent) return 'Choose agent'
  const builtInAntigravity =
    !!task.agentId && !!builtInAgentDefinition(task.agentId) && isAntigravityHarness(agent)
  const name =
    !task.agentId || builtInAntigravity
      ? (acpHarnessName(agent, installations) ?? harnessNames[agent.provider])
      : agent.name
  const model = modelDisplayName(agent.model, modelName)
  if (agent.provider === 'opencode' && harnessName)
    return [!task.agentId ? harnessName : `${name} · ${harnessName}`, model]
      .filter(Boolean)
      .join(' · ')
  return !task.agentId || builtInAntigravity
    ? model || name
    : [name, model].filter(Boolean).join(' · ')
}
