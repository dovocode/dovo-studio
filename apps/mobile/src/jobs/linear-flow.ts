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

/** A concurrent canvas restructure needs a fresh review. For unchanged topology,
 * reconcile each edited field against the version the user actually saw. */
export function mergeAutomation(
  baseline: Automation,
  draft: Automation,
  current: Automation,
): Automation {
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
  const pick = <T>(name: string, before: T, mine: T, theirs: T): T => {
    if (same(before, mine)) return theirs
    if (same(before, theirs) || same(mine, theirs)) return mine
    const values = name.endsWith('.schedule')
      ? ' · Yours ' + String(mine) + ' · Saved ' + String(theirs)
      : ''
    throw new Error(
      'Both devices changed ' + name + values + '. Review the saved automation before saving.',
    )
  }
  const graph = (a: Automation) => [a.nodes.map((n) => n.id).sort(), a.edges]
  if (!same(graph(baseline), graph(current)) || !same(graph(baseline), graph(draft))) {
    if (!same(current.nodes, baseline.nodes) || !same(current.edges, baseline.edges))
      throw new Error('The saved steps changed. Reopen the automation to review its connections.')
  }
  const nodes = draft.nodes.map((node) => {
    const before = baseline.nodes.find((item) => item.id === node.id)
    const saved = current.nodes.find((item) => item.id === node.id)
    if (!before || !saved) return node
    const keys = new Set([
      ...Object.keys(before.data),
      ...Object.keys(node.data),
      ...Object.keys(saved.data),
    ])
    const data = { ...saved.data }
    for (const key of keys as Set<keyof AutomationData>) {
      const field = pick(
        node.data.label + '.' + key,
        before.data[key],
        node.data[key],
        saved.data[key],
      )
      if (field === undefined) delete data[key]
      else Object.assign(data, { [key]: field })
    }
    return {
      ...saved,
      position: pick('step position', before.position, node.position, saved.position),
      data,
    }
  })
  const merged = {
    ...current,
    nodes,
    edges: draft.edges,
    name: pick('name', baseline.name, draft.name, current.name),
    policy: pick('policy', baseline.policy, draft.policy, current.policy),
    monitor: pick('monitor', baseline.monitor, draft.monitor, current.monitor),
  }
  if (!linearNodes(merged)) throw new Error('The merged automation must have one connected path.')
  return merged
}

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
  const trigger = (flow.nodes ?? []).find((node) => node.data.kind === 'trigger')?.data
  if (trigger?.trigger === 'once')
    return `One time · ${trigger.runAt?.replace('T', ' ') ?? 'Choose a time'} · ${trigger.timezone}`
  if (trigger?.trigger === 'schedule')
    return `${namedSchedules.find((choice) => choice.id === trigger.schedule)?.name ?? trigger.schedule} · ${trigger.timezone}`
  if (trigger?.trigger === 'github')
    return `GitHub · ${githubEventChoices.find((item) => item.id === trigger.github?.event)?.name ?? 'Event'} · ${trigger.github?.repository ?? ''}`
  if (trigger?.trigger === 'mcp-event') return `MCP event · ${trigger.mcpEvent?.name ?? ''}`
  return trigger?.trigger === 'webhook' ? 'Webhook' : 'Manual'
}
