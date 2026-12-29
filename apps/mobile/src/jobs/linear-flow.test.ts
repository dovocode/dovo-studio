import { describe, expect, it } from 'vite-plus/test'
import type { Automation } from '@dovo/protocol'
import {
  automationChanges,
  mergeAutomation,
  linearNodes,
  newAutomationNode,
  triggerSummary,
  withLinearNodes,
} from './linear-flow'

const defaults = { repositoryId: 'project', agentId: 'agent', timezone: 'Europe/Amsterdam' }
function fixture(): Automation {
  return withLinearNodes({ id: 'flow', name: 'Review', enabled: false, nodes: [], edges: [] }, [
    newAutomationNode('trigger', 'trigger', defaults),
    {
      ...newAutomationNode('task', 'task', defaults),
      data: {
        ...newAutomationNode('task', 'task', defaults).data,
        objective: 'Review the repository',
      },
    },
    newAutomationNode('review', 'review', defaults),
  ])
}
describe('mobile automation editing', () => {
  it('follows connections rather than canvas array order', () => {
    const flow = fixture()
    flow.nodes.reverse()
    expect(linearNodes(flow)?.map((node) => node.id)).toEqual(['trigger', 'task', 'review'])
  })
  it('refuses branches, disconnected nodes and cycles instead of flattening them', () => {
    const flow = fixture()
    expect(
      linearNodes({
        ...flow,
        edges: [
          { id: '1', source: 'trigger', target: 'task' },
          { id: '2', source: 'trigger', target: 'review' },
        ],
      }),
    ).toBeNull()
    expect(linearNodes({ ...flow, edges: flow.edges.slice(1) })).toBeNull()
    expect(
      linearNodes({
        ...flow,
        edges: [
          { id: '1', source: 'trigger', target: 'task' },
          { id: '2', source: 'task', target: 'trigger' },
        ],
      }),
    ).toBeNull()
  })
  it('reorders steps without losing objectives, identity or trigger enablement', () => {
    const flow = fixture()
    const result = withLinearNodes(flow, [flow.nodes[0], flow.nodes[2], flow.nodes[1]])
    expect(result.enabled).toBe(false)
    expect(result.nodes.at(-1)?.data.objective).toBe('Review the repository')
    expect(linearNodes(result)?.map((node) => node.id)).toEqual(['trigger', 'review', 'task'])
    expect(result.edges.map((edge) => [edge.source, edge.target])).toEqual([
      ['trigger', 'review'],
      ['review', 'task'],
    ])
  })
})

it('preserves a one-time date and time zone through mobile edits and summaries', () => {
  const flow = fixture()
  const trigger = flow.nodes[0].data
  trigger.trigger = 'once'
  trigger.runAt = '2026-10-28T09:30'
  trigger.timezone = 'Europe/Amsterdam'
  const edited = withLinearNodes(flow, linearNodes(flow)!)
  expect(edited.nodes[0].data).toMatchObject({
    trigger: 'once',
    runAt: trigger.runAt,
    timezone: trigger.timezone,
  })
  expect(triggerSummary(edited)).toBe('One time · 2026-10-28 09:30 · Europe/Amsterdam')
})

it('names the calendar schedules that the editor offers', () => {
  const flow = fixture()
  Object.assign(flow.nodes[0].data, {
    trigger: 'schedule',
    schedule: 'FREQ=MONTHLY;BYDAY=1MO;BYHOUR=9;BYMINUTE=0',
    timezone: 'UTC',
  })
  expect(triggerSummary(flow)).toBe('Monthly · 1st Monday at 09:00 · UTC')
})

it('saves edited routine options, clears removed ones and leaves unchanged ones out', () => {
  const flow = fixture()
  const policy = { startupRetry: true }
  expect(automationChanges(flow, { ...flow, name: ' Nightly ', policy })).toEqual({
    name: { before: 'Review', after: 'Nightly' },
    nodes: { before: flow.nodes, after: flow.nodes },
    edges: { before: flow.edges, after: flow.edges },
    policy: { before: null, after: policy },
  })
  expect(automationChanges({ ...flow, policy }, flow)).toMatchObject({
    policy: { before: policy, after: null },
  })
})

it('merges concurrent step edits and preserves a pause, rejecting overlapping schedules', () => {
  const baseline = { ...fixture(), enabled: true }
  const mine = structuredClone(baseline),
    saved = structuredClone(baseline)
  mine.nodes[1].data.objective = 'Updated'
  saved.enabled = false
  saved.nodes[0].data.schedule = '15 4 * * *'
  const result = mergeAutomation(baseline, mine, saved)
  expect(result.enabled).toBe(false)
  expect(result.nodes[0].data.schedule).toBe('15 4 * * *')
  expect(result.nodes[1].data.objective).toBe('Updated')
  mine.nodes[0].data.schedule = '30 4 * * *'
  expect(() => mergeAutomation(baseline, mine, saved)).toThrow(
    'Yours 30 4 * * * · Saved 15 4 * * *',
  )
})
