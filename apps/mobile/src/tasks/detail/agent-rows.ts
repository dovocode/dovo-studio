import {
  compareSubagentsDescending,
  permissionPolicyLabel,
  resolveTaskAgent,
  type Agent,
  type NestedThread,
  type Subagent,
  type Task,
  type taskThreadInputSummary,
  type ThreadWatchEntry,
  type ThreadWatchSummary,
} from '@dovo/protocol'

export type AgentRow = { agent: Subagent; depth: number }
export type ChildAttention = 'Needs approval' | 'Needs input'

/** Questions routed to the parent agent are already absent from the input summary. */
export function childAttention(
  inputs: ReturnType<typeof taskThreadInputSummary>,
): ChildAttention | undefined {
  if (inputs?.approvals) return 'Needs approval'
  return inputs?.questions || inputs?.otherInputs ? 'Needs input' : undefined
}

export function childAccessLabel(task: Task, agents: readonly Agent[]) {
  const agent = resolveTaskAgent(task, agents)
  return agent && permissionPolicyLabel(agent)
}

const pauseReasonLabels: Record<NonNullable<ThreadWatchSummary['pauseReason']>, string> = {
  'studio-tools-disabled': 'Studio Threads turned off',
  'parent-permissions-changed': 'Parent permissions changed',
}

function remoteAccessLabel(
  facts: Pick<ThreadWatchEntry, 'permission' | 'approvalPolicy' | 'sandboxMode'> | undefined,
) {
  if (!facts?.permission) return undefined
  // Snapshots omit the provider. Only Pi names an access mode differently.
  return permissionPolicyLabel({ ...facts, provider: 'codex', permission: facts.permission })
}

type RemoteChildFacts = { access?: string; pauseReason?: string }
const remoteChildKey = (runtimeId: string | null, threadId: string) =>
  JSON.stringify([runtimeId, threadId])

/** Access and pause details that the shared thread tree does not carry. */
export function remoteChildFacts(
  tasks: readonly Task[],
  localRuntimeId: string | null,
  supported = true,
): ReadonlyMap<string, RemoteChildFacts> {
  const facts = new Map<string, RemoteChildFacts>()
  if (!supported) return facts
  const watches = tasks.flatMap((task) => task.threadWatches ?? [])
  for (const { snapshot } of watches)
    for (const entry of snapshot?.threads ?? snapshot?.entries ?? [])
      facts.set(remoteChildKey(entry.runtimeId, entry.threadId), {
        access: remoteAccessLabel(entry),
      })
  for (const watch of watches) {
    const key = remoteChildKey(
      watch.snapshot?.runtimeId ?? (watch.runtimeId === 'local' ? localRuntimeId : watch.runtimeId),
      watch.threadId,
    )
    const known = facts.get(key)
    facts.set(key, {
      access: remoteAccessLabel(watch.snapshot) ?? known?.access,
      pauseReason: watch.pauseReason ? pauseReasonLabels[watch.pauseReason] : known?.pauseReason,
    })
  }
  return facts
}

/** Adds access, approval and pause details to the activity line of each child row. */
export function withRemoteFacts(
  children: readonly NestedThread[],
  facts: ReadonlyMap<string, RemoteChildFacts>,
  uiText: (text: string) => string,
): NestedThread[] {
  return children.map((child) => {
    const known = facts.get(
      remoteChildKey(child.runtimeIdentity ?? child.runtimeId, child.threadId),
    )
    const status = child.paused
      ? (known?.pauseReason ?? 'Paused')
      : child.online && child.approvals
        ? 'Needs approval'
        : undefined
    const details = [status, known?.access].flatMap((text) => (text ? [uiText(text)] : []))
    return {
      ...child,
      activity: [...details, child.activity].filter(Boolean).join(' · ') || undefined,
      children: withRemoteFacts(child.children, facts, uiText),
    }
  })
}

/**
 * Orders agents as one nested list. A child follows the agent that started it, or the child
 * thread that owns it. Branches that need an approval come first, then
 * branches that need other input from the user.
 */
export function agentRows(
  agents: readonly Subagent[],
  ownerThreadId: (agent: Subagent) => string | undefined,
  attention: (agent: Subagent) => ChildAttention | undefined,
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
    const rank = (rows: AgentRow[]) => {
      const needs = rows.map((row) => attention(row.agent))
      return needs.includes('Needs approval') ? 0 : needs.includes('Needs input') ? 1 : 2
    }
    return branches
      .map((rows) => ({ rows, rank: rank(rows) }))
      .sort(
        (a, b) => a.rank - b.rank || compareSubagentsDescending(a.rows[0]!.agent, b.rows[0]!.agent),
      )
      .flatMap(({ rows }) => rows)
  }
  const rows = level(children.get(undefined) ?? [], 0)
  // Saved parent links can form a loop. Those agents still need a row.
  return [...rows, ...agents.flatMap((agent) => branch(agent, 0))]
}
