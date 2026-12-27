import {
  defaultPipelineWait,
  defaultTaskHarness,
  automationRruleChoices,
  automationScheduleChoices,
  githubEventChoices,
} from '@dovo/protocol'
import type { Automation, AutomationData, AutomationNode, WorkspacePatch } from '@dovo/protocol'

/** Mobile edits a single ordered path; never flatten a canvas with branches or missing nodes. */
export function linearNodes(flow: Automation): AutomationNode[] | null {
  const trigger = flow.nodes.filter((node) => node.data.kind === 'trigger')
  const nodes = new Map(flow.nodes.map((node) => [node.id, node]))
  if (
    trigger.length !== 1 ||
    nodes.size !== flow.nodes.length ||
    flow.edges.length !== nodes.size - 1
  )
    return null
  const ordered: AutomationNode[] = []
  let current: AutomationNode | undefined = trigger[0]
  while (current && !ordered.some((node) => node.id === current?.id)) {
    const id: string = current.id
    if (flow.edges.filter((edge) => edge.target === id).length !== (ordered.length ? 1 : 0))
      return null
    ordered.push(current)
    const next = flow.edges.filter((edge) => edge.source === id)
    if (next.length > 1) return null
    current = next[0] ? nodes.get(next[0].target) : undefined
  }
  return !current && ordered.length === nodes.size ? ordered : null
}

export function withLinearNodes(flow: Automation, nodes: AutomationNode[]): Automation {
  return {
    ...flow,
    nodes: nodes.map((node, index) => ({ ...node, position: { x: 60 + index * 340, y: 170 } })),
    edges: nodes.slice(1).map((node, index) => {
      const source = nodes[index].id
      return (
        flow.edges.find((edge) => edge.source === source && edge.target === node.id) ?? {
          id: `${source}:${node.id}`,
          source,
          target: node.id,
        }
      )
    }),
  }
}

export function newAutomationNode(
  id: string,
  kind: AutomationData['kind'] | 'pipeline-wait',
  defaults: { repositoryId: string; agentId: string; timezone: string },
): AutomationNode {
  return {
    id,
    type: 'automation',
    position: { x: 60, y: 170 },
    data: {
      kind: kind === 'pipeline-wait' ? 'review' : kind,
      label:
        kind === 'trigger'
          ? 'Start'
          : kind === 'review'
            ? 'Review before continuing'
            : kind === 'pipeline-wait'
              ? 'Wait for CI'
              : 'Agent task',
      trigger: 'manual',
      schedule: '0 9 * * 1-5',
      timezone: defaults.timezone,
      objective: '',
      repositoryId: defaults.repositoryId,
      agentId: '',
      ...(kind === 'task' ? { harness: defaultTaskHarness('codex') } : {}),
      ...(kind === 'pipeline-wait' ? { pipelineWait: defaultPipelineWait } : {}),
      execution: 'worktree',
    },
  }
}

export const scheduleChoices = automationScheduleChoices

const namedSchedules = [...automationScheduleChoices, ...automationRruleChoices]

/** Null clears an optional field, because JSON drops undefined values. */
export function automationChanges(
  baseline: Automation,
  draft: Automation,
): WorkspacePatch['changes'] {
  const options = (['policy', 'monitor'] as const).flatMap((key) =>
    JSON.stringify(baseline[key]) === JSON.stringify(draft[key])
      ? []
      : [[key, { before: baseline[key] ?? null, after: draft[key] ?? null }] as const],
  )
  return {
    name: { before: baseline.name, after: draft.name.trim() },
    nodes: { before: baseline.nodes, after: draft.nodes },
    edges: { before: baseline.edges, after: draft.edges },
    ...Object.fromEntries(options),
  }
}

export function triggerSummary(flow: Automation) {
  const trigger = flow.nodes.find((node) => node.data.kind === 'trigger')?.data
  if (trigger?.trigger === 'once')
    return `One time · ${trigger.runAt?.replace('T', ' ') ?? 'Choose a time'} · ${trigger.timezone}`
  if (trigger?.trigger === 'schedule')
    return `${namedSchedules.find((choice) => choice.id === trigger.schedule)?.name ?? trigger.schedule} · ${trigger.timezone}`
  if (trigger?.trigger === 'github')
    return `GitHub · ${githubEventChoices.find((item) => item.id === trigger.github?.event)?.name ?? 'Event'} · ${trigger.github?.repository ?? ''}`
  if (trigger?.trigger === 'mcp-event') return `MCP event · ${trigger.mcpEvent?.name ?? ''}`
  return trigger?.trigger === 'webhook' ? 'Webhook' : 'Manual'
}
