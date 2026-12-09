import { expect, it } from 'vite-plus/test'
import type { TaskTurn } from '@dovo/studio-core'
import { conversationTurns, createConversationTurnKeys } from './conversation-turns'

const turn = (assistantId: string, status: TaskTurn['status']): TaskTurn => ({
  id: assistantId,
  assistantId,
  status,
  agentId: '',
  provider: 'codex',
  model: 'test',
  startedAt: '',
})

it('keeps visible turn keys when older pages reveal its request or metadata regroups it', () => {
  const retain = createConversationTurnKeys()
  const message = (id: string) => ({ id, role: 'assistant' as const, text: id })
  const group = (...ids: string[]) => ({
    id: ids[0]!,
    status: 'completed' as const,
    messages: ids.map(message),
  })
  const initial = retain([group('reply')])[0]!
  const paged = retain([group('prompt', 'update', 'reply')])[0]!
  expect(paged.key).toBe(initial.key)
  const split = retain([group('prompt'), group('update', 'reply')])
  expect(split[1]?.key).toBe(initial.key)
  expect(new Set(split.map((item) => item.key)).size).toBe(split.length)
  const merged = retain([group('prompt', 'update', 'reply')])[0]!
  expect(merged.key).toBe(initial.key)
  retain([])
  expect(retain([group('reply')])[0]?.key).not.toBe(initial.key)
})

it('keeps the active turn key when a pending steer prompt merges in or splits out', () => {
  const retain = createConversationTurnKeys()
  const runningTurn = {
    id: 'u1',
    status: 'running' as const,
    messages: [
      { id: 'u1', role: 'user' as const, text: 'Initial request' },
      { id: 'a1', role: 'assistant' as const, text: 'Working on it' },
    ],
  }
  const pendingSteer = {
    id: 'u-steer',
    status: 'waiting' as const,
    messages: [{ id: 'u-steer', role: 'user' as const, text: 'Change direction' }],
  }
  const initial = retain([runningTurn])
  const withPending = retain([runningTurn, pendingSteer])
  expect(withPending[0]?.key).toBe(initial[0]?.key)
  const merged = retain([
    {
      id: 'u1',
      status: 'running' as const,
      messages: [
        ...runningTurn.messages,
        { id: 'u-steer', role: 'user' as const, text: 'Change direction' },
        { id: 'a2', role: 'assistant' as const, text: '' },
      ],
    },
  ])
  expect(merged[0]?.key).toBe(initial[0]?.key)
  // If a pending steer attached to a running turn falls back to a new turn after the run ends,
  // the completed turn still keeps its key while the new turn gets a fresh key.
  const attachedRetain = createConversationTurnKeys()
  const attached = attachedRetain([
    {
      id: 'u1',
      status: 'running' as const,
      messages: [
        ...runningTurn.messages,
        { id: 'u-steer', role: 'user' as const, text: 'Follow up' },
      ],
    },
  ])
  const splitAfterFinish = attachedRetain([
    { ...runningTurn, status: 'completed' as const },
    {
      id: 'u-steer',
      status: 'running' as const,
      messages: [
        { id: 'u-steer', role: 'user' as const, text: 'Follow up' },
        { id: 'a2', role: 'assistant' as const, text: '' },
      ],
    },
  ])
  expect(splitAfterFinish[0]?.key).toBe(attached[0]?.key)
  expect(splitAfterFinish[1]?.key).not.toBe(attached[0]?.key)
})

it('uses one marker per user input, including resumed work through completion', () => {
  const messages = [
    { id: 'u1', role: 'user' as const, text: 'Fix it' },
    { id: 'a1', role: 'assistant' as const, text: 'Investigating' },
    { id: 'a2', role: 'assistant' as const, text: 'Continuing' },
    { id: 'u2', role: 'user' as const, text: 'Another request' },
  ]
  const running = conversationTurns({
    messages,
    turns: [turn('a1', 'completed'), turn('a2', 'running')],
  })
  expect(running.map((group) => [group.id, group.status, group.messages.length])).toEqual([
    ['u1', 'running', 3],
    ['u2', 'waiting', 1],
  ])
  expect(conversationTurns({ messages, turns: [turn('a2', 'completed')] })[0]?.status).toBe(
    'completed',
  )
  expect(conversationTurns({ messages, turns: [turn('a2', 'failed')] })[0]?.status).toBe('failed')
  expect(conversationTurns({ messages, turns: [turn('a2', 'cancelled')] })[0]?.status).toBe(
    'cancelled',
  )
})

it('keeps queued user requests separate and supports legacy assistant-only history', () => {
  expect(conversationTurns({ messages: [] })).toEqual([])
  const groups = conversationTurns({
    messages: [
      { id: 'a', role: 'assistant', text: 'Imported response' },
      { id: 'u1', role: 'user', text: '' },
      { id: 'u2', role: 'user', text: 'Queued follow-up' },
    ],
  })
  expect(groups.map((group) => [group.id, group.status])).toEqual([
    ['a', 'completed'],
    ['u1', 'waiting'],
    ['u2', 'waiting'],
  ])
})

it('keeps fallback steering attempts in one user-visible run', () => {
  const task = {
    messages: [
      { id: 'u1', role: 'user' as const, text: 'Original' },
      { id: 'a1', role: 'assistant' as const, text: 'First attempt' },
      { id: 'u2', role: 'user' as const, text: 'Steer' },
      { id: 'a2', role: 'assistant' as const, text: 'Replacement' },
    ],
    turns: [
      {
        id: 'attempt1',
        runId: 'run',
        assistantId: 'a1',
        status: 'cancelled' as const,
        startedAt: '',
        agentId: 'agent',
        provider: 'codex' as const,
        model: '',
      },
      {
        id: 'attempt2',
        runId: 'run',
        assistantId: 'a2',
        status: 'completed' as const,
        startedAt: '',
        agentId: 'agent',
        provider: 'codex' as const,
        model: '',
      },
    ],
  }
  const groups = conversationTurns(task)
  expect(groups).toHaveLength(1)
  expect(groups[0]?.messages).toHaveLength(4)
  expect(groups[0]?.status).toBe('completed')
})
