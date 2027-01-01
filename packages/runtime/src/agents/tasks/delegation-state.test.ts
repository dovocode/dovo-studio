import { expect, it } from 'vite-plus/test'
import {
  summarizeTask,
  subagentMetadata,
  projectSubagentList,
  type Agent,
  type Subagent,
  type TaskSummary,
} from '@dovo/protocol'
import { projectDelegatedAgents } from './delegation-state'
const agents: Agent[] = [
  {
    id: 'agent',
    name: 'Agent',
    provider: 'claude',
    model: 'default',
    instructions: '',
    permission: 'ask',
    endpoint: '',
  },
]
function task(id: string, parentTaskId?: string): TaskSummary {
  return summarizeTask({
    id,
    title: id,
    repositoryId: 'repo',
    agentId: 'agent',
    status: 'done',
    createdAt: '2026-10-01T00:00:00Z',
    messages: [{ id: `${id}-prompt`, role: 'user', text: `Prompt ${id}` }],
    files: [],
    draft: '',
    example: false,
    ...(parentTaskId ? { delegation: { parentTaskId, parentRunId: 'run', key: id } } : {}),
  })
}
const native: Subagent = {
  id: 'provider-native',
  provider: 'claude',
  name: 'Explore',
  status: 'completed',
  startedAt: '2026-10-01T00:00:00Z',
  updatedAt: '2026-10-01T00:00:00Z',
}
it('drops Dovo child records when children are deleted and keeps provider-native records', () => {
  const first = projectDelegatedAgents(
    [{ ...task('parent'), subagents: [native] }, task('a', 'parent'), task('b', 'parent')],
    agents,
  )
  const parent = first[0]
  expect(parent.subagents?.map((record) => record.id)).toEqual(['provider-native', 'a', 'b'])
  expect(parent.subagents?.filter((record) => record.source === 'dovo')).toHaveLength(2)
  const afterOne = projectDelegatedAgents([parent, first[2]], agents)
  expect(afterOne[0].subagents?.map((record) => record.id)).toEqual(['provider-native', 'b'])
  const afterAll = projectDelegatedAgents([afterOne[0]], agents)
  expect(afterAll[0].subagents).toEqual([native])
  const children = new Set(afterAll.map((item) => item.id))
  const dangling = (afterAll[0].subagents ?? []).filter(
    (record) => record.source === 'dovo' && !children.has(record.taskId ?? ''),
  )
  expect(dangling).toEqual([])
})
it('removes a stale Dovo record even when no delegated tasks remain anywhere', () => {
  const stale: Subagent = {
    ...native,
    id: 'gone',
    source: 'dovo',
    taskId: 'gone',
  }
  const projected = projectDelegatedAgents([{ ...task('parent'), subagents: [stale] }], agents)
  expect(projected[0].subagents).toEqual([])
})
it('returns the same parent object when nothing changed', () => {
  const tasks = [task('parent'), task('a', 'parent')]
  const once = projectDelegatedAgents(tasks, agents)
  const twice = projectDelegatedAgents(once, agents)
  expect(twice[0]).toBe(once[0])
  const plain = projectDelegatedAgents([task('solo')], agents)
  expect(plain[0].subagents).toBeUndefined()
})
it('labels an admitted draft child as queued instead of actively running', () => {
  const child = { ...task('child', 'parent'), status: 'draft' as const }
  const projected = projectDelegatedAgents([task('parent'), child], agents)
  expect(projected[0].subagents?.[0]).toMatchObject({ queued: true, activity: 'Queued' })
})

it('keeps the requested model and shows the executed model after preset changes', () => {
  const child = task('child', 'parent')
  child.history = {
    ...child.history,
    latestTurn: {
      id: 'turn',
      assistantId: 'answer',
      agentId: 'agent',
      provider: 'claude',
      model: 'actual-model',
      requestedModel: 'requested-model',
      executedModel: 'actual-model',
      reasoning: 'high',
      startedAt: '2026-11-15T00:00:00Z',
      status: 'completed',
    },
  }
  const parent = projectDelegatedAgents(
    [task('parent'), child],
    [{ ...agents[0], model: 'changed-preset' }],
  )[0]
  const record = parent.subagents?.[0]
  expect(record).toMatchObject({
    model: 'requested-model',
    executedModel: 'actual-model',
    reasoning: 'high',
  })
  if (!record) throw new Error('Missing child')
  const list = projectSubagentList([record])
  expect(subagentMetadata(list[0])).toContain('actual-model')
  expect(subagentMetadata(list[0])).not.toContain('requested-model')
  const updated = projectSubagentList([{ ...record, executedModel: 'later-model' }], list)
  expect(updated).not.toBe(list)
  expect(subagentMetadata(updated[0])).toContain('later-model')
})

it('does not claim an executed model from a configured preset', () => {
  const record = projectDelegatedAgents([task('parent'), task('child', 'parent')], agents)[0]
    .subagents?.[0]
  expect(record).toMatchObject({ model: 'default' })
  expect(record?.executedModel).toBeUndefined()
})

it('projects a cancelled child with stale subagentInbox as stopped instead of working', () => {
  const child: TaskSummary = {
    ...task('child', 'parent'),
    status: 'cancelled',
    subagentInbox: [
      {
        id: 'native-result:1',
        role: 'user',
        text: 'Stopped',
        subagentResultId: 'native-result:1',
        createdAt: '',
      },
    ],
    subagents: [
      {
        ...native,
        status: 'stopped',
        sessionLive: false,
        finishedAt: '2026-10-01T00:01:00Z',
        completion: 'queued',
        completionId: 'native-result:1',
      },
    ],
  }
  const parent = projectDelegatedAgents([task('parent'), child], agents)[0]
  expect(parent.subagents?.[0]).toMatchObject({ id: 'child', status: 'stopped' })
  expect(parent.subagents?.[0]?.finishedAt).toBeDefined()
})

it('caps projected Dovo child prompts to a bounded preview', () => {
  const longPrompt = 'A'.repeat(2500)
  const child = task('child', 'parent')
  child.history = { ...child.history, firstUserText: longPrompt }
  const projected = projectDelegatedAgents([task('parent'), child], agents)[0].subagents?.[0]
  expect(projected?.prompt).toBeDefined()
  expect(projected!.prompt!.length).toBeLessThanOrEqual(500)
  expect(projected!.prompt!.endsWith('…')).toBe(true)
})
