import { effectivePermissionPolicy, permissionPolicyIssue, type Agent } from '@dovo/protocol'
import type { AgentRun } from '../../execution/types.js'

/** Validate before provider launch; restrict callbacks as well as native settings. */
export function checkedPolicyRun(run: AgentRun, provider: Agent['provider']): AgentRun {
  const issue = permissionPolicyIssue({ ...run.agent, provider })
  if (issue) throw new Error(issue)
  // Only the native adapter sees this copy. The task grant retains the delegation ceiling.
  if (run.coordinatorOnly) {
    const resources = run.agent.resources
    return {
      ...run,
      disableSubagents: true,
      agent: {
        ...run.agent,
        resources: resources && {
          ...resources,
          mcpServers: resources.mcpServers.filter((server) => server.name === 'dovo_task'),
        },
        ...(provider === 'acp'
          ? {
              permission: 'ask' as const,
              acpMode: 'default',
              approvalPolicy: undefined,
              sandboxMode: undefined,
            }
          : {
              permission: 'read-only' as const,
              approvalPolicy: provider === 'codex' ? ('never' as const) : undefined,
              sandboxMode: provider === 'codex' ? ('read-only' as const) : undefined,
            }),
      },
    }
  }
  const policy = effectivePermissionPolicy(run.agent, { textOnly: run.tools === 'none' })
  return policy.readOnly && run.agent.permission !== 'read-only'
    ? { ...run, agent: { ...run.agent, permission: 'read-only' } }
    : run
}

/** Only governs operations mediated by Dovo; it cannot create a native sandbox. */
export function toolPolicyDisposition(
  run: AgentRun,
  operation: 'read' | 'edit' | 'execute' | 'other',
): 'allow' | 'ask' | 'deny' {
  const policy = effectivePermissionPolicy(run.agent, { textOnly: run.tools === 'none' })
  if (policy.textOnly) return 'deny'
  if (run.coordinatorOnly || policy.readOnly) return operation === 'read' ? 'allow' : 'deny'
  if (operation === 'read') return 'allow'
  if (policy.approvalPolicy === 'never') return 'allow'
  if (policy.autoAcceptEdits && operation === 'edit') return 'allow'
  return 'ask'
}
