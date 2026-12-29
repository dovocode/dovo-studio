import { expect, it } from 'vite-plus/test'
import type { Agent, Subagent, Task } from '@dovo/protocol'
import { createTask } from '@dovo/studio-core'
import { childEscalations, childRun, runLabel, taskRun } from '../list/child-run'
import { raceHotkeyIndex } from '../race/race-hotkeys'
import { subagentControls } from './subagent-row'

const parent: Task = {
  ...createTask({ title: 'Parent', repositoryId: 'repo', agentId: '', objective: '' }),
  id: 'parent',
}
const child = (changes: Partial<Task>): Task => ({ ...parent, id: 'child', ...changes })
const agent = (changes: Partial<Subagent>): Subagent => ({
  id: 'agent',
  provider: 'claude',
  name: 'Researcher',
  status: 'working',
  startedAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
  ...changes,
})

it('#127 maps Alt+1 to Alt+4 to contenders and leaves other keys alone', () => {
  const key = (code: string, changes = {}) =>
    raceHotkeyIndex(
      {
        code,
        altKey: true,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        defaultPrevented: false,
        repeat: false,
        ...changes,
      },
      3,
    )
  expect(key('Digit1')).toBe(0)
  expect(key('Digit3')).toBe(2)
  expect(key('Digit4')).toBeUndefined()
  expect(key('KeyA')).toBeUndefined()
  expect(key('Digit1', { altKey: false })).toBeUndefined()
  expect(key('Digit1', { metaKey: true })).toBeUndefined()
  // The composer's effort picker handles Alt+digit first.
  expect(key('Digit1', { defaultPrevented: true })).toBeUndefined()
})

it('#128 steers only the running child thread it belongs to', () => {
  const dovo = agent({ source: 'dovo', taskId: 'child' })
  const running = child({ status: 'running', activeRunId: 'run-1' })
  expect(subagentControls(parent, dovo, running, [parent, running])).toEqual({
    steer: { taskId: 'child', runId: 'run-1' },
    stop: { path: '/api/tasks/cancel', input: { id: 'child', runId: 'run-1' } },
  })
  const finished = child({ status: 'review' })
  expect(subagentControls(parent, dovo, finished, [parent, finished])).toEqual({})
  expect(subagentControls(parent, undefined, undefined, [parent])).toEqual({})
})

it('#128 stops a provider agent alone, unless the provider cannot', () => {
  expect(subagentControls(parent, agent({}), undefined, [parent])).toMatchObject({
    stop: { path: '/api/tasks/stop-agents', input: { id: 'parent', childId: 'agent' } },
  })
  expect(
    subagentControls(parent, agent({ canStopIndividual: false }), undefined, [parent]),
  ).toEqual({})
})

it('#129 labels a child with its model and effort, and prefers what the owner reports', () => {
  const agents = [{ id: 'a', provider: 'claude', model: 'claude-opus-5-6', reasoning: 'low' }]
  const own = taskRun(child({ agentId: 'a' }), agents as unknown as Agent[])
  expect(own).toEqual({ model: 'claude-opus-5-6', effort: 'low' })
  expect(childRun({ reportedEffort: 'xhigh' }, own)).toEqual({
    model: 'claude-opus-5-6',
    effort: 'xhigh',
  })
  expect(runLabel(childRun({ reportedEffort: 'xhigh' }, own))).toMatch(/Opus.* · /)
  expect(runLabel({ model: '', effort: '' })).toBe('')
})

it('#129 counts escalations only while the child can receive an answer', () => {
  const waiting = { online: true, paused: false, approvals: 1, questions: 2 }
  expect(childEscalations(waiting)).toBe(3)
  expect(childEscalations({ ...waiting, online: false })).toBe(0)
  expect(childEscalations({ ...waiting, paused: true })).toBe(0)
})
