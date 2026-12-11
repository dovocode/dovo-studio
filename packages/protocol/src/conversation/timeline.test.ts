import { expect, it } from 'vite-plus/test'
import { defaultTaskHarness, type Task, type TaskTurn } from '../workspace'
import { recentTools } from '../automation/activity'
import {
  conversationTurns,
  createConversationTimeline,
  conversationHarnessHandoffs,
  conversationPresentation,
  conversationMessageTurns,
  conversationToolsByMessage,
  unassignedConversationTools,
  threadTimeline,
} from './timeline'

const turn: TaskTurn = {
  id: 'attempt',
  runId: 'run',
  assistantId: 'after',
  status: 'completed',
  agentId: 'agent',
  provider: 'codex',
  model: '',
  startedAt: '2026-10-03T10:00:01Z',
  finishedAt: '2026-10-03T10:01:00Z',
}
const messages: Task['messages'] = [
  {
    id: 'request',
    turnId: 'attempt',
    role: 'user',
    text: 'Fix it',
    createdAt: '2026-10-03T10:00:00Z',
  },
  {
    id: 'before',
    turnId: 'attempt',
    role: 'assistant',
    text: 'First.Second.',
    textBreaks: [6, 13],
    createdAt: '2026-10-03T10:00:02Z',
  },
  {
    id: 'steer',
    turnId: 'attempt',
    role: 'user',
    text: 'Clarification',
    createdAt: '2026-10-03T10:00:10Z',
  },
  {
    id: 'after',
    turnId: 'attempt',
    role: 'assistant',
    text: 'Final answer.',
    createdAt: '2026-10-03T10:00:11Z',
  },
]
const task = { messages, turns: [turn] }

it('retains the timeline index during streaming and rebuilds it when older messages or tools arrive', () => {
  const project = createConversationTimeline()
  const first = project(task)
  const tools = recentTools([
    {
      id: 'tool',
      kind: 'tool',
      scope: 'thread',
      summary: 'Read',
      time: turn.startedAt,
      payload: JSON.stringify({ turnId: turn.id, toolId: 'read', status: 'completed' }),
    },
  ])
  const stream = {
    turns: [...task.turns],
    messages: [...messages.slice(0, -1), { ...messages.at(-1)!, text: 'Updated final answer.' }],
  }
  const second = project(stream)
  expect(second.index).toBe(first.index)
  expect(second.groups).toEqual(conversationTurns(stream))
  expect(second.index.presentation()).toEqual(conversationPresentation(stream))
  expect(second.index.activity(tools)).toBe(first.index.activity(tools))
  expect(second.index.activity(tools).byMessage.get('after')).toEqual(tools)
  const earlier = {
    ...stream,
    messages: [{ ...messages[0]!, id: 'older-request' }, ...stream.messages],
  }
  const third = project(earlier)
  expect(third.index).not.toBe(second.index)
  expect(third.index.activity(tools).byMessage).toEqual(conversationToolsByMessage(earlier, tools))
  expect(third.index.activity([]).byMessage.size).toBe(0)
  expect(third.groups).toEqual(conversationTurns(earlier))
})

it('regroups a legacy answer when it changes between empty and substantive text', () => {
  const project = createConversationTimeline()
  const withoutTurn = { messages: [{ ...messages.at(-1)!, text: ' ' }] }
  const waiting = project(withoutTurn)
  expect(waiting.groups[0]?.status).toBe('waiting')
  const answered = project({ messages: [messages.at(-1)!] })
  expect(answered.index).not.toBe(waiting.index)
  expect(answered.groups[0]?.status).toBe('completed')
})

it('places a saved harness handoff before the next request and shows it at the end until then', () => {
  const handoff = {
    ...task,
    harnessHandoff: {
      id: 'switch',
      provider: 'claude' as const,
      createdAt: '2026-10-03T10:01:30Z',
    },
  }
  const marker = { previousProvider: 'codex', provider: 'claude' }
  expect(conversationHarnessHandoffs(handoff, false).latest).toEqual(marker)

  const request: Task['messages'][number] = {
    id: 'next',
    role: 'user',
    text: 'Continue',
    createdAt: '2026-10-03T10:02:00Z',
  }
  const nextTurn: TaskTurn = {
    ...turn,
    id: 'claude-turn',
    runId: 'next-run',
    assistantId: 'next-reply',
    provider: 'claude',
    startedAt: '2026-10-03T10:02:01Z',
  }
  const nextMessages: Task['messages'] = [
    { ...request, turnId: nextTurn.id, createdAt: '2026-10-03T10:01:20Z' },
    { id: 'next-reply', turnId: nextTurn.id, role: 'assistant', text: 'Continuing' },
  ]
  expect(
    conversationHarnessHandoffs({ ...handoff, messages: [...messages, request] }, false),
  ).toEqual({
    before: new Map([['next', marker]]),
  })
  const next = { messages: [...messages, ...nextMessages], turns: [turn, nextTurn] }
  expect(
    conversationHarnessHandoffs({ ...next, harnessHandoff: handoff.harnessHandoff }, false),
  ).toEqual({
    before: new Map([['next', marker]]),
  })
  expect(conversationHarnessHandoffs(next, false).before.get('next')).toEqual(marker)
  expect(
    conversationHarnessHandoffs({ ...handoff, messages: nextMessages, turns: [nextTurn] }, true)
      .before.size,
  ).toBe(0)
})

it('resolves Antigravity and named ACP labels on harness handoff markers', () => {
  const antigravityHarness = {
    ...defaultTaskHarness('acp'),
    acpInstallationId: 'antigravity-acp',
  }
  const legacyReceipt = {
    ...task,
    harness: antigravityHarness,
    harnessHandoff: {
      id: 'switch-to-antigravity',
      provider: 'acp' as const,
      createdAt: '2026-10-03T10:01:30Z',
    },
  }
  expect(conversationHarnessHandoffs(legacyReceipt, false).latest).toEqual({
    previousProvider: 'codex',
    provider: 'acp',
    label: 'Antigravity',
  })

  const followUp: Task['messages'][number] = {
    id: 'next-acp',
    role: 'user',
    text: 'Continue with Antigravity',
    createdAt: '2026-10-03T10:02:00Z',
    turnId: 'acp-turn',
  }
  const acpTurn: TaskTurn = {
    ...turn,
    id: 'acp-turn',
    runId: 'acp-run',
    assistantId: 'acp-reply',
    agentId: '',
    provider: 'acp',
    startedAt: '2026-10-03T10:02:01Z',
  }
  const withAcpTurn = {
    ...legacyReceipt,
    messages: [
      ...messages,
      followUp,
      { id: 'acp-reply', turnId: acpTurn.id, role: 'assistant' as const, text: 'On it' },
    ],
    turns: [turn, acpTurn],
  }
  expect(conversationHarnessHandoffs(withAcpTurn, false).before.get('next-acp')).toEqual({
    previousProvider: 'codex',
    provider: 'acp',
    label: 'Antigravity',
  })

  const kiroFollowUp: Task['messages'][number] = {
    id: 'next-kiro',
    role: 'user',
    text: 'Switch to Kiro',
    createdAt: '2026-10-03T10:03:00Z',
    turnId: 'kiro-turn',
  }
  const kiroTurn: TaskTurn = {
    ...acpTurn,
    id: 'kiro-turn',
    runId: 'kiro-run',
    assistantId: 'kiro-reply',
    harnessLabel: 'kiro',
    startedAt: '2026-10-03T10:03:01Z',
  }
  expect(
    conversationHarnessHandoffs(
      {
        messages: [
          ...withAcpTurn.messages,
          kiroFollowUp,
          { id: 'kiro-reply', turnId: kiroTurn.id, role: 'assistant' as const, text: 'Done' },
        ],
        turns: [turn, { ...acpTurn, harnessLabel: 'Antigravity' }, kiroTurn],
      },
      false,
      undefined,
      { acpInstallations: [{ id: 'kiro', name: 'Kiro' } as never] },
    ).before,
  ).toEqual(
    new Map([
      ['next-acp', { previousProvider: 'codex', provider: 'acp', label: 'Antigravity' }],
      [
        'next-kiro',
        {
          previousProvider: 'acp',
          previousLabel: 'Antigravity',
          provider: 'acp',
          label: 'Kiro',
        },
      ],
    ]),
  )
})

function legacyMessageTurns(input: Pick<Task, 'messages' | 'turns'>) {
  const byId = new Map(input.turns?.map((item) => [item.id, item]))
  const result = new Map<string, TaskTurn>()
  const positions = new Map(input.messages.map((message, index) => [message.id, index]))
  for (const item of input.turns ?? []) {
    const end = positions.get(item.assistantId)
    if (end === undefined) continue
    result.set(item.assistantId, item)
    const start = Date.parse(item.startedAt)
    if (!Number.isFinite(start)) continue
    for (let index = end - 1; index >= 0; index--) {
      const message = input.messages[index]!
      const time = Date.parse(message.createdAt ?? '')
      if (!Number.isFinite(time) || time < start) break
      if (!message.turnId && !result.has(message.id)) result.set(message.id, item)
    }
  }
  for (const message of input.messages) {
    const owner = message.turnId ? byId.get(message.turnId) : undefined
    if (owner) result.set(message.id, owner)
  }
  return result
}

it('matches legacy ownership for overlapping, unordered, invalid and duplicate histories', () => {
  let seed = 0x12345678
  const random = (limit: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return (seed >>> 8) % limit
  }
  const times = [
    undefined,
    '',
    'invalid',
    '2026-01-01T00:00:00Z',
    '2026-01-01T00:00:01Z',
    '2025-01-01T00:00:00Z',
  ]
  for (let sample = 0; sample < 2000; sample++) {
    const input: Pick<Task, 'messages' | 'turns'> = {
      messages: Array.from({ length: random(30) }, () => ({
        id: `message-${random(12)}`,
        role: random(2) ? 'assistant' : 'user',
        text: '',
        createdAt: times[random(times.length)],
        turnId: [undefined, '', 'missing', `turn-${random(8)}`][random(4)],
      })),
      turns: Array.from({ length: random(15) }, () => ({
        ...turn,
        id: `turn-${random(8)}`,
        assistantId: `message-${random(14)}`,
        startedAt: times[random(times.length)] ?? '',
      })),
    }
    expect([...conversationMessageTurns(input)]).toEqual([...legacyMessageTurns(input)])
  }
})

it('preserves earlier timestamp ownership, later duplicate assistants and explicit overrides', () => {
  const first = { ...turn, id: 'first', assistantId: 'answer', startedAt: '2026-01-01T00:00:00Z' }
  const second = { ...first, id: 'second' }
  const input: Pick<Task, 'messages' | 'turns'> = {
    messages: [
      { id: 'implicit', role: 'user', text: '', createdAt: '2026-01-01T00:00:01Z' },
      {
        id: 'explicit',
        role: 'user',
        text: '',
        createdAt: '2026-01-01T00:00:01Z',
        turnId: 'second',
      },
      { id: 'answer', role: 'assistant', text: '', createdAt: '2026-01-01T00:00:01Z' },
    ],
    turns: [first, second],
  }
  expect([...conversationMessageTurns(input)]).toEqual([...legacyMessageTurns(input)])
  expect(conversationMessageTurns(input).get('implicit')).toBe(first)
  expect(conversationMessageTurns(input).get('explicit')).toBe(second)
  expect(conversationMessageTurns(input).get('answer')).toBe(second)
})

it('keeps native steering in one logical turn and marks exactly one header and final reply', () => {
  const groups = conversationTurns(task)
  expect(groups).toHaveLength(1)
  expect(groups[0]?.messages.map((message) => message.id)).toEqual([
    'request',
    'before',
    'steer',
    'after',
  ])
  const presentation = [...conversationPresentation(task).entries()]
  expect(presentation.filter(([, item]) => item.header).map(([id]) => id)).toEqual(['before'])
  expect(presentation.filter(([, item]) => item.final).map(([id]) => id)).toEqual(['after'])
  expect(conversationMessageTurns(task).get('before')).toBe(turn)
})

it('recovers native steering ownership in older timestamped conversations', () => {
  const legacy = {
    ...task,
    messages: messages.map((message) => ({ ...message, turnId: undefined })),
  }
  expect(conversationTurns(legacy)).toHaveLength(1)
  expect(conversationMessageTurns(legacy).get('before')).toBe(turn)
})

it('does not merge an independent request or change an imported message without turn records', () => {
  const next = {
    ...turn,
    id: 'next',
    runId: 'next',
    assistantId: 'next-answer',
    startedAt: '2026-10-03T10:02:00Z',
  }
  expect(
    conversationTurns({
      messages: [
        ...messages,
        { id: 'next-request', turnId: 'next', role: 'user', text: 'Different request' },
        { id: 'next-answer', turnId: 'next', role: 'assistant', text: 'Done' },
      ],
      turns: [turn, next],
    }),
  ).toHaveLength(2)
  expect(
    conversationTurns({ messages: [{ id: 'old', role: 'assistant', text: 'Imported' }] }),
  ).toMatchObject([{ id: 'old', status: 'completed' }])
})

it('keeps a late tool completion on the assistant message where the tool started', () => {
  const events = recentTools([
    {
      id: 'finished',
      time: '2026-10-03T10:00:20Z',
      scope: 'task',
      kind: 'tool',
      summary: 'Tool result',
      payload: JSON.stringify({
        turnId: 'attempt',
        messageId: 'after',
        toolId: 'command',
        status: 'completed',
        textOffset: 3,
      }),
    },
    {
      id: 'started',
      time: '2026-10-03T10:00:03Z',
      scope: 'task',
      kind: 'tool',
      summary: 'Command',
      payload: JSON.stringify({
        turnId: 'attempt',
        messageId: 'before',
        toolId: 'command',
        status: 'running',
        textOffset: 6,
      }),
    },
  ])
  expect(events[0]).toMatchObject({ messageId: 'before', textOffset: 6, status: 'completed' })
  const byMessage = conversationToolsByMessage(task, events)
  expect(byMessage.get('before')).toHaveLength(1)
  expect(byMessage.has('after')).toBe(false)
  expect(
    conversationToolsByMessage(
      task,
      events.map((event) => ({ ...event, messageId: undefined })),
    ).get('before'),
  ).toHaveLength(1)
})

it('never cuts a hyphenated word or unfinished prose when a tool event arrives', () => {
  const text = 'Linking will appear only on right-click or long-press.'
  const tools = recentTools([
    {
      id: 'command',
      time: turn.startedAt,
      kind: 'tool',
      scope: 'task',
      summary: 'Command',
      payload: JSON.stringify({
        turnId: turn.id,
        toolId: 'command',
        status: 'running',
        textOffset: text.indexOf('-press'),
      }),
    },
  ])
  const blocks = threadTimeline(text, tools)
  expect(blocks.filter((block) => block.kind === 'text')).toEqual([
    { kind: 'text', offset: 0, text },
  ])
})

it('keeps completed provider messages distinct even on old orphaned assistant messages', () => {
  expect(
    threadTimeline(messages[1]!.text, [], [], messages[1]!.textBreaks).map((block) =>
      block.kind === 'text' ? block.text : block.kind,
    ),
  ).toEqual(['First.', 'Second.'])
})

it('preserves the initiating time across replacement executions and opens failed work', () => {
  const replacement = {
    ...turn,
    id: 'replacement',
    assistantId: 'after',
    startedAt: '2026-10-03T10:00:15Z',
    status: 'failed' as const,
  }
  const result = conversationTurns({
    messages: messages.map((message) =>
      message.id === 'after' || message.id === 'steer'
        ? { ...message, turnId: 'replacement' }
        : message,
    ),
    turns: [{ ...turn, assistantId: 'before', status: 'cancelled' }, replacement],
  })
  expect(result).toHaveLength(1)
  expect(result[0]?.turn).toMatchObject({
    id: 'replacement',
    status: 'failed',
    startedAt: turn.startedAt,
  })
})

it('starts a new group for an independent promptless logical run, but retains resumed attempts', () => {
  const next = {
    ...turn,
    id: 'wake',
    runId: 'wake',
    assistantId: 'wake-reply',
    startedAt: '2026-10-03T11:00:00Z',
  }
  const task = {
    messages: [
      ...messages,
      { id: 'wake-reply', role: 'assistant' as const, turnId: 'wake', text: 'Background result' },
    ],
    turns: [turn, next],
  }
  expect(conversationTurns(task).map((group) => group.id)).toEqual(['request', 'wake-reply'])
  expect(conversationTurns({ ...task, turns: [turn, { ...next, runId: 'run' }] })).toHaveLength(1)
})

it('does not promote previous commentary when the terminal assistant message has no answer', () => {
  const task = {
    messages: messages.map((message) =>
      message.id === 'after' ? { ...message, text: '' } : message,
    ),
    turns: [turn],
  }
  expect(
    [...conversationPresentation(task)].filter(([, item]) => item.final).map(([id]) => id),
  ).toEqual(['after'])
})

it('groups failures with adjacent tools while preserving execution boundaries', () => {
  const tools = ['completed', 'failed', 'completed', 'completed'].map((status, index) => ({
    id: String(index),
    status,
    time: turn.startedAt,
    startedAt: turn.startedAt,
    kind: 'tool',
    scope: 'task',
    summary: 'Command',
    payload: '{}',
    turnId: index === 3 ? 'replacement' : 'attempt',
    textOffset: 0,
  }))
  const groups = threadTimeline('', tools).filter((block) => block.kind === 'activity')
  expect(groups.map((block) => block.tools.map((tool) => tool.id))).toEqual([
    ['0', '1', '2'],
    ['3'],
  ])
  expect(new Set(groups.map((block) => block.key)).size).toBe(2)
})

it('keeps a tool group disclosure stable when new activity events update the same tool', () => {
  const tool = {
    id: 'start-event',
    status: 'running',
    time: turn.startedAt,
    kind: 'tool',
    scope: 'task',
    summary: 'Command',
    payload: '{}',
    turnId: turn.id,
    textOffset: 0,
  }
  const before = threadTimeline('', [tool])
  const after = threadTimeline('', [{ ...tool, id: 'completion-event', status: 'completed' }])
  expect(before[0]?.kind === 'activity' && before[0].key).toBe(
    after[0]?.kind === 'activity' && after[0].key,
  )
})

it.each(['artifacts', 'images', 'reasoning'])(
  'shows %s only at their owning message, never in the fallback when history is unloaded',
  (kind) => {
    const reference = {
      id: 'a2ecfb4a-d6c3-40bd-8695-f40a352fb612',
      taskId: 'task',
      title: 'Design',
      format: 'html',
      revision: 1,
    }
    const tools = recentTools([
      {
        id: 'artifact',
        time: '2026-10-03T10:00:05Z',
        kind: kind === 'reasoning' ? 'reasoning' : 'tool',
        scope: 'task',
        summary: kind === 'reasoning' ? 'Reasoning summary' : 'Design',
        payload: JSON.stringify({
          turnId: turn.id,
          messageId: 'before',
          toolId: 'artifact',
          status: 'completed',
          ...(kind === 'artifacts'
            ? { artifacts: [reference] }
            : kind === 'images'
              ? { toolImages: [{ eventId: 'image', index: 0 }] }
              : { reasoning: { text: 'Inspect the branch first.' } }),
        }),
      },
      {
        id: 'orphan',
        time: '2026-10-03T10:00:06Z',
        kind: kind === 'reasoning' ? 'reasoning' : 'tool',
        scope: 'task',
        summary: kind === 'reasoning' ? 'Reasoning summary' : 'Legacy artifact',
        payload: JSON.stringify(
          kind === 'artifacts'
            ? { artifacts: [{ ...reference, revision: 2 }] }
            : kind === 'images'
              ? { toolImages: [{ eventId: 'orphan-image', index: 0 }] }
              : { reasoning: { text: 'Orphaned reasoning.' } },
        ),
      },
      {
        id: 'legacy',
        time: '2026-10-03T10:00:07Z',
        kind: 'tool',
        scope: 'task',
        summary: 'Legacy command',
        payload: '{}',
      },
    ])
    expect(
      conversationToolsByMessage(task, tools)
        .get('before')
        ?.map((tool) => tool.id),
    ).toEqual(['artifact'])
    expect(unassignedConversationTools(task, tools).map((tool) => tool.id)).toEqual(['legacy'])
    const partial = { ...task, messages: messages.filter((message) => message.id === 'after') }
    expect(unassignedConversationTools(partial, tools).map((tool) => tool.id)).toEqual(['legacy'])
  },
)

it('places events at the first completed message boundary across duplicate and out-of-range offsets', () => {
  const offsets = [-5, 0, 1, 10, 10.5, 20, 35, 40, 80]
  const tools = offsets.map((textOffset, index) => ({
    id: String(index),
    time: turn.startedAt,
    kind: 'tool',
    scope: 'task',
    summary: 'Tool',
    payload: '{}',
    status: 'completed',
    textOffset,
  }))
  const blocks = threadTimeline('x'.repeat(40), tools, [], [30, 10, 20, 10, -10, 80])
  const placed = new Map(
    blocks.flatMap((block) =>
      block.kind === 'activity' ? block.tools.map((tool) => [tool.id, block.offset] as const) : [],
    ),
  )
  expect(offsets.map((_, index) => placed.get(String(index)))).toEqual([
    0, 0, 10, 10, 20, 20, 40, 40, 40,
  ])
  expect(
    blocks
      .filter((block) => block.kind === 'text')
      .map((block) => block.text)
      .join(''),
  ).toBe('x'.repeat(40))
})

it('keeps reasoning traces above streaming text instead of pushing them to the bottom', () => {
  const streamingText = 'Streaming response that continues after reasoning.'
  const reasoning = {
    id: 'reason-1',
    turnId: 'turn-1',
    kind: 'reasoning' as const,
    scope: 'task',
    time: '2026-12-05T18:00:01.000Z',
    summary: 'Reasoning',
    payload: JSON.stringify({ kind: 'reasoning', output: 'Checking the layout.' }),
    status: 'completed',
    textOffset: 8,
  }
  const withoutBreaks = threadTimeline(streamingText, [reasoning], [], [])
  expect(withoutBreaks.map((block) => block.kind)).toEqual(['activity', 'text'])
  expect(withoutBreaks[0]).toMatchObject({ kind: 'activity', offset: 0 })

  const withBreak = threadTimeline(streamingText, [reasoning], [], [8])
  expect(withBreak.map((block) => block.kind)).toEqual(['text', 'activity', 'text'])
  expect(withBreak[1]).toMatchObject({ kind: 'activity', offset: 8 })
})
