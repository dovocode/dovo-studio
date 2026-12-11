import { effectivePermissionPolicy } from '../auth/permission-policy.js'
import { resolveProviderAccess } from '../auth/access.js'
import { isLocalEndpointPath } from '../runtime/connection/shared-settings-policy.js'
import type { Agent, TaskHarness } from '../workspace.js'

/** Launch settings belong to the provider that supplied them. */
export function changeAgentProvider(agent: Agent, provider: TaskHarness['provider']): Agent {
  if (agent.provider === provider) return agent
  const policy = effectivePermissionPolicy(agent)
  const permission =
    agent.sandboxMode && policy.sandboxMode !== 'danger-full-access'
      ? 'read-only'
      : agent.permission !== 'read-only' && agent.approvalPolicy && agent.approvalPolicy !== 'never'
        ? 'ask'
        : agent.permission
  return {
    ...agent,
    provider,
    model: '',
    reasoning: '',
    serviceTier: undefined,
    cyberAccessProgram: undefined,
    cloudIntegrations: undefined,
    acpInstallationId: undefined,
    acpMode: undefined,
    acpConfig: undefined,
    endpoint: '',
    executablePath: undefined,
    configDirectory: undefined,
    args: [],
    approvalPolicy: undefined,
    sandboxMode: undefined,
    permission:
      agent.sandboxMode && permission === 'read-only'
        ? 'read-only'
        : resolveProviderAccess(provider, permission),
  }
}

export function agentConnectionValue(agent: Agent): string {
  if (agent.provider === 'opencode') return agent.endpoint
  if (agent.acpInstallationId) return agent.executablePath ?? ''
  return agent.executablePath || agent.endpoint
}

export function changeAgentConnection(agent: Agent, value: string): Agent {
  if (agent.provider === 'opencode') return { ...agent, endpoint: value }
  if (agent.acpInstallationId) return { ...agent, executablePath: value, endpoint: '' }
  const trimmed = value.trim()
  if (!trimmed) return { ...agent, executablePath: undefined, endpoint: '' }
  if (!isLocalEndpointPath(trimmed) && !/^https?:\/\//i.test(trimmed))
    return { ...agent, executablePath: undefined, endpoint: trimmed }
  return { ...agent, executablePath: value, endpoint: '' }
}

/** Provider shortcuts must not select an unrelated role using the same provider. */
export function providerConfiguration(
  agents: readonly Agent[],
  installation: { provider: TaskHarness['provider']; name: string; installationId?: string },
) {
  return agents.find(
    (agent) =>
      agent.provider === installation.provider &&
      agent.acpInstallationId === installation.installationId &&
      agent.name.trim().toLowerCase() === installation.name.trim().toLowerCase(),
  )
}
