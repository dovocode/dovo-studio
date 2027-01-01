import { expect, it } from 'vite-plus/test'
import { decode, taskSchema, type Task, type Subagent, type ThreadWatchSummary } from '../index.js'
import {
  taskIsWorking,
  taskBackgroundTerminalCount,
  taskRunningSubagentCount,
} from './task-working.js'
import { hasUnreadTaskActivity, hasUnviewedTaskCompletion } from '../workspace.js'

const parent = decode(taskSchema, {
  id: 'parent',
  title: 'Parent',
  repositoryId: '',
  agentId: '',
  status: 'review',
  createdAt: '',
  messages: [],
  files: [],
  draft: '',
  example: false,
  turns: [
    {
      id: 'turn',
      assistantId: 'reply',
      agentId: '',
      provider: 'codex',
      model: '',
      status: 'completed',
      startedAt: '',
    },
  ],
})
const child: Subagent = {
  id: 'child',
  name: 'Child',
  provider: 'codex',
  status: 'working',
  sessionLive: true,
  startedAt: '',
  updatedAt: '',
}

it.each([undefined, 'dovo'] as const)(
  'keeps a parent active across completion of its own turn (%s)',
  (source) => {
    const task: Task = { ...parent, subagents: [{ ...child, source }] }
    expect(taskIsWorking(task)).toBe(true)
    expect(hasUnreadTaskActivity(task)).toBe(true)
    expect(hasUnviewedTaskCompletion(task)).toBe(false)
    task.subagents = [{ ...child, source, status: 'completed', finishedAt: '2026-10-26T00:00:00Z' }]
    expect(taskIsWorking(task)).toBe(false)
    expect(hasUnviewedTaskCompletion(task)).toBe(true)
  },
)

it('does not treat stale native metadata or ordinary drafts as active work', () => {
  expect(taskIsWorking({ ...parent, status: 'draft' })).toBe(false)
  expect(taskIsWorking({ ...parent, subagents: [{ ...child, sessionLive: false }] })).toBe(false)
  expect(taskIsWorking({ ...parent, subagents: [{ ...child, status: 'stopped' }] })).toBe(false)
  expect(taskIsWorking({ ...parent, subagents: [{ ...child, status: 'unknown' }] })).toBe(true)
})

it('keeps remote delegated children active, including unknown/offline state, until they finish or pause', () => {
  const watch: ThreadWatchSummary = {
    runtimeId: 'mac',
    threadId: 'child',
    computerName: 'Mac',
    relation: 'spawned',
    status: 'watching',
    offline: true,
    delegated: true,
  }
  expect(taskIsWorking({ ...parent, threadWatches: [watch] })).toBe(true)
  expect(taskIsWorking({ ...parent, threadWatches: [{ ...watch, paused: true }] })).toBe(false)
  expect(taskIsWorking({ ...parent, threadWatches: [{ ...watch, status: 'completed' }] })).toBe(
    false,
  )
  expect(taskIsWorking({ ...parent, threadWatches: [{ ...watch, delegated: false }] })).toBe(false)
})

it('keeps terminal-only activity Open while an agent waiting on a shell stays Working', () => {
  const shell: Subagent = { ...child, provider: 'claude', kind: 'background', background: true }
  const task = { ...parent, subagents: [shell] }
  expect(taskIsWorking(task)).toBe(false)
  expect(taskBackgroundTerminalCount(task)).toBe(1)
  expect(taskIsWorking({ ...task, status: 'running' })).toBe(true)
  expect(taskIsWorking({ ...parent, subagents: [{ ...child, background: true }] })).toBe(true)
  expect(taskIsWorking({ ...task, subagents: [{ ...shell, completion: 'pending' }] })).toBe(false)
  for (const stopped of [
    { ...shell, sessionLive: false },
    { ...shell, status: 'completed' as const, finishedAt: '2026-10-29T12:00:00Z' },
    { ...shell, status: 'stopped' as const },
  ])
    expect(taskBackgroundTerminalCount({ subagents: [stopped] })).toBe(0)
})

it('counts running workers independently of queued, completed, and terminal work', () => {
  const agents: Subagent[] = [
    child,
    { ...child, id: 'delegated', source: 'dovo', taskId: 'delegated' },
    { ...child, id: 'provider-unknown', status: 'unknown' },
    { ...child, id: 'queued', source: 'dovo', queued: true },
    { ...child, id: 'background', kind: 'background' },
    { ...child, id: 'stale', sessionLive: false },
    { ...child, id: 'completed', status: 'completed', completion: 'pending' },
    { ...child, id: 'finished', finishedAt: '2026-10-29T12:00:00Z' },
  ]
  expect(taskRunningSubagentCount({ subagents: agents })).toBe(3)
  expect(taskBackgroundTerminalCount({ subagents: agents })).toBe(1)
  expect(taskRunningSubagentCount({})).toBe(0)
})

it('does not keep cancelled or done threads working for unread subagent inbox or pending completions', () => {
  const inbox = [
    {
      id: 'native-result:1',
      role: 'user' as const,
      text: 'Result',
      subagentResultId: 'native-result:1',
      createdAt: '',
    },
  ]
  const pendingNative: Subagent = {
    ...child,
    status: 'stopped',
    sessionLive: false,
    finishedAt: '2026-10-29T12:00:00Z',
    completion: 'pending',
    completionId: 'native-result:1',
  }
  expect(taskIsWorking({ ...parent, status: 'review', subagentInbox: inbox })).toBe(true)
  expect(taskIsWorking({ ...parent, status: 'cancelled', subagentInbox: inbox })).toBe(false)
  expect(taskIsWorking({ ...parent, status: 'done', subagentInbox: inbox })).toBe(false)
  expect(taskIsWorking({ ...parent, status: 'cancelled', subagents: [pendingNative] })).toBe(false)
  expect(taskIsWorking({ ...parent, status: 'cancelled', queue: inbox })).toBe(false)
  expect(taskIsWorking({ ...parent, status: 'cancelled', subagents: [child] })).toBe(true)
})
