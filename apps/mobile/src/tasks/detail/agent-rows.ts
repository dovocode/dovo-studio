import type { Subagent } from '@dovo/protocol'

export type AgentRow = { agent: Subagent; depth: number }

/**
 * Orders agents as one nested list. A child follows the agent that started it, or the child
 * thread that owns it. Branches that wait for the user come first.
 */
export function agentRows(
  agents: readonly Subagent[],
  ownerThreadId: (agent: Subagent) => string | undefined,
  waiting: (agent: Subagent) => boolean,
): AgentRow[] {
  const byId = new Map<string, Subagent>()
  for (const agent of agents) {
    byId.set(agent.id, agent)
    if (agent.source === 'dovo' && agent.taskId) byId.set(agent.taskId, agent)
  }
  const children = new Map<Subagent | undefined, Subagent[]>()
  for (const agent of agents) {
    const parent = [agent.parentId, ownerThreadId(agent)]
      .map((id) => (id ? byId.get(id) : undefined))
      .find((candidate) => candidate && candidate !== agent)
    children.set(parent, [...(children.get(parent) ?? []), agent])
  }
  const visited = new Set<Subagent>()
  const branch = (agent: Subagent, depth: number): AgentRow[] => {
    if (visited.has(agent)) return []
    visited.add(agent)
    return [{ agent, depth }, ...level(children.get(agent) ?? [], depth + 1)]
  }
  const level = (siblings: readonly Subagent[], depth: number): AgentRow[] => {
    const branches = siblings.map((agent) => branch(agent, depth))
    const needsUser = (rows: AgentRow[]) => rows.some((row) => waiting(row.agent))
    return [
      ...branches.filter((rows) => needsUser(rows)),
      ...branches.filter((rows) => !needsUser(rows)),
    ].flat()
  }
  const rows = level(children.get(undefined) ?? [], 0)
  // Saved parent links can form a loop. Those agents still need a row.
  return [...rows, ...agents.flatMap((agent) => branch(agent, 0))]
}
