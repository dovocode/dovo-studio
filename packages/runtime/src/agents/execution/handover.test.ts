import { expect, it, vi } from 'vite-plus/test'
import type { ChatMessage } from '@dovo/protocol'
import type { AgentRun } from './types'
import {
  completedTurnMessageIds,
  handoverHistory,
  handoverNotice,
  recoverContext,
} from './handover'

const compose = (messages: readonly ChatMessage[], omitted: boolean) =>
  [handoverNotice(omitted), ...messages.map((message) => `${message.role}: ${message.text}`)]
    .filter(Boolean)
    .join('\n\n')
const message = (id: string, text: string, role: ChatMessage['role'] = 'user'): ChatMessage => ({
  id,
  text,
  role,
})

it('keeps original and pending requests intact and retains a recent suffix within a byte budget', () => {
  const messages = [
    message('original', 'Original requirement'),
    message('old', 'x'.repeat(1500), 'assistant'),
    message('recent', 'Recent result', 'assistant'),
    message('pending', 'Latest request'),
  ]
  const before = structuredClone(messages)
  const replay = handoverHistory(messages, new Set(['pending']), compose, 450)
  expect(replay.messages.map((m) => m.id)).toEqual(['original', 'recent', 'pending'])
  expect(replay.prompt).toContain('Earlier conversation omitted')
  expect(Buffer.byteLength(replay.prompt)).toBeLessThanOrEqual(450)
  expect(messages).toEqual(before)
})

it('preserves all unconsumed input, attachments and review metadata', () => {
  const pending = {
    ...message('pending', 'Review this'),
    review: true,
    attachments: [{ id: 'image', name: 'image.png', mime: 'image/png', size: 1 }],
  }
  const messages = [
    message('original', 'Original'),
    message('old', 'x'.repeat(3000), 'assistant'),
    message('unconsumed', 'Also keep this'),
    pending,
  ]
  const replay = handoverHistory(messages, new Set(['unconsumed', 'pending']), compose, 500)
  expect(replay.messages).toContainEqual(pending)
  expect(replay.prompt).toContain('Also keep this')
})

it('does not truncate an oversized request or supplemental context to force a handover', () => {
  expect(() =>
    handoverHistory(
      [message('original', 'a'.repeat(2000)), message('pending', 'latest')],
      new Set(['pending']),
      compose,
      500,
    ),
  ).toThrow('exceed the handover budget')
  expect(() =>
    handoverHistory(
      [message('a', 'small')],
      new Set(),
      (messages, omitted) => compose(messages, omitted) + 'x'.repeat(2000),
      500,
    ),
  ).toThrow('exceed the handover budget')
})

it('measures unicode bytes and leaves a fitting transcript unchanged', () => {
  const messages = [
    message('a', 'Original'),
    message('b', '🦋'.repeat(300), 'assistant'),
    message('c', 'latest'),
  ]
  expect(handoverHistory(messages, new Set(), compose, 500).messages.map((m) => m.id)).toEqual([
    'a',
    'c',
  ])
  expect(handoverHistory(messages, new Set(), compose, 2000)).toEqual({
    messages,
    prompt: compose(messages, false),
  })
})

it('identifies completed turn history up to the last completed turn', () => {
  const messages: ChatMessage[] = [
    { id: 'u1', role: 'user', text: 'Original', turnId: 't1' },
    { id: 'a1', role: 'assistant', text: 'Done 1', turnId: 't1' },
    { id: 'u2', role: 'user', text: 'Second', turnId: 't2' },
    { id: 'a2', role: 'assistant', text: 'Done 2', turnId: 't2' },
    { id: 'u3', role: 'user', text: 'Interrupted', turnId: 't3' },
    { id: 'a3', role: 'assistant', text: 'Partial', turnId: 't3' },
    { id: 'u4', role: 'user', text: 'Continue' },
  ]
  expect(completedTurnMessageIds(messages, [])).toEqual([])
  expect(
    completedTurnMessageIds(messages, [{ id: 't3', status: 'cancelled', assistantId: 'a3' }]),
  ).toEqual([])
  expect(
    completedTurnMessageIds(messages, [
      { id: 't1', status: 'completed', assistantId: 'a1' },
      { id: 't2', status: 'completed', assistantId: 'a2' },
      { id: 't3', status: 'cancelled', assistantId: 'a3' },
    ]),
  ).toEqual(['u1', 'a1', 'u2', 'a2'])
  // Falls back to turnId when the final assistant message is absent from the filtered view.
  expect(
    completedTurnMessageIds(
      messages.filter((entry) => entry.id !== 'a2'),
      [
        { id: 't1', status: 'completed', assistantId: 'a1' },
        { id: 't2', status: 'completed', assistantId: 'a2' },
        { id: 't3', status: 'failed', assistantId: 'a3' },
      ],
    ),
  ).toEqual(['u1', 'a1', 'u2'])
})

function input(): AgentRun {
  return {
    agent: {
      id: 'agent',
      name: 'Test',
      provider: 'codex',
      model: '',
      instructions: '',
      permission: 'ask',
      endpoint: '',
    },
    cwd: '/tmp',
    prompt: 'Latest request',
    sessionId: 'full-session',
    signal: new AbortController().signal,
    onText: vi.fn<AgentRun['onText']>(),
    onActivity: vi.fn<AgentRun['onActivity']>(),
    onSession: vi.fn<AgentRun['onSession']>(),
    onPromptAccepted: vi.fn<NonNullable<AgentRun['onPromptAccepted']>>(),
    approve: vi.fn<AgentRun['approve']>(async () => 'deny' as const),
    ask: vi.fn<AgentRun['ask']>(async () => null),
  }
}
it('recovers an explicit pre-accept context rejection once using the exact fresh payload', async () => {
  const run = input()
  const fresh = vi.fn<(run: AgentRun) => Promise<AgentRun>>(async (run) => ({
    ...run,
    sessionId: undefined,
    prompt: 'Bounded history + Latest request',
  }))
  const calls: AgentRun[] = []
  const adapter = recoverContext(
    {
      run: async (run) => {
        calls.push(run)
        if (run.sessionId) throw new Error('context_length_exceeded')
        run.onSession('recovered')
        run.onText('Done')
      },
    },
    fresh,
    () => false,
  )
  await adapter.run(run)
  expect(calls).toHaveLength(2)
  expect(calls[1]).toMatchObject({
    sessionId: undefined,
    prompt: 'Bounded history + Latest request',
  })
  expect(run.onSession).toHaveBeenCalledWith('recovered')
  expect(run.onText).toHaveBeenCalledWith('Done')
})

it.each([
  'accepted',
  'output',
  'permission',
  'tool',
  'steer',
  'compact',
  'goal',
  'fresh',
  'abort',
  'unrelated',
] as const)('never replays after %s', async (kind) => {
  const run = input()
  if (kind === 'compact') run.compact = true
  if (kind === 'goal') run.goal = { action: 'get' }
  if (kind === 'fresh') run.sessionId = undefined
  if (kind === 'abort') run.signal = AbortSignal.abort()
  if (kind === 'steer')
    run.onSteer = (steer) => {
      void steer?.({ id: 'steered', prompt: 'Extra request' })
    }
  const fresh = vi.fn<(run: AgentRun) => Promise<AgentRun>>(async (run) => ({
    ...run,
    sessionId: undefined,
  }))
  const adapter = recoverContext(
    {
      run: async (run) => {
        if (kind === 'accepted') run.onPromptAccepted?.()
        if (kind === 'output') run.onText('partial')
        if (kind === 'permission') await run.approve('command', 'details')
        if (kind === 'tool') run.onEvent?.('tool.started', {})
        if (kind === 'steer') {
          run.onSteer?.(async () => {})
        }
        throw new Error(kind === 'unrelated' ? 'connection lost' : 'prompt is too long')
      },
    },
    fresh,
    () => false,
  )
  await expect(adapter.run(run)).rejects.toThrow(
    kind === 'unrelated' ? 'connection lost' : 'prompt is too long',
  )
  expect(fresh).not.toHaveBeenCalled()
})

it('preserves background work and the exhausted identity if recovery is blocked or cannot fit', async () => {
  const fresh = vi.fn<(run: AgentRun) => Promise<AgentRun>>(async () => {
    throw new Error('cannot fit')
  })
  const run = vi.fn<(run: AgentRun) => Promise<void>>(async () => {
    throw new Error('context window full')
  })
  await expect(recoverContext({ run }, fresh, () => true).run(input())).rejects.toThrow(
    'background commands are still active',
  )
  expect(fresh).not.toHaveBeenCalled()
  await expect(recoverContext({ run }, fresh, () => false).run(input())).rejects.toThrow(
    'cannot fit',
  )
  expect(run).toHaveBeenCalledTimes(2)
})

it('surfaces fresh-session rejection without a retry loop', async () => {
  const run = vi.fn<(run: AgentRun) => Promise<void>>(async () => {
    throw new Error('context_length_exceeded')
  })
  await expect(
    recoverContext(
      { run },
      async (input) => ({ ...input, sessionId: undefined }),
      () => false,
    ).run(input()),
  ).rejects.toThrow('context_length_exceeded')
  expect(run).toHaveBeenCalledTimes(2)
})

it.each([
  ['Failed to read session full-session: connection timed out', false],
  ['input stream closed: request timeout exceeded', false],
  ['Session full-session-other not found', false],
  ['Thread other not found while resuming full-session', false],
  ['Session full-session: credential file not found', false],
  ['Context window is full', true],
  ['Prompt exceeds the maximum context length', true],
  ["Thread 'full-session' does not exist", true],
  ['Session not found: full-session', true],
  [
    '⚠ agent executor error: generating and executing: Error 0, Message: antigravity executor: invalid Gemini function call history: request.contents[147]: functionCall appears before 2 pending functionResponse part(s), Status: , Details: []',
    true,
  ],
  [
    '⚠ agent executor error: expected pending tool step at index 3533, got status CORTEX_STEP_STATUS_CANCELED--',
    true,
  ],
  [
    '⚠ agent executor error: expected pending tool step at index 793, got status CORTEX_STEP_STATUS_DONE',
    true,
  ],
  [
    'serializer encountered non-tool step 3475 of type CORTEX_STEP_TYPE_PLANNER_RESPONSE with unexpected status CORTEX_STEP_STATUS_GENERATING',
    true,
  ],
  [
    'messages.14: `tool_use` ids were found without `tool_result` blocks immediately after: toolu_01',
    true,
  ],
  [
    "An assistant message with 'tool_calls' must be followed by tool messages responding to each 'tool_call_id'.",
    true,
  ],
] as const)(
  'replaces the provider session only for an explicit recovery error: %s',
  async (message, recover) => {
    const calls: Array<string | undefined> = []
    const attempt = recoverContext(
      {
        run: async (run) => {
          calls.push(run.sessionId)
          if (run.sessionId) throw new Error(message)
        },
      },
      async (run) => ({ ...run, sessionId: undefined }),
      () => false,
    ).run(input())
    if (recover) await attempt
    else await expect(attempt).rejects.toThrow(message)
    expect(calls).toEqual(recover ? ['full-session', undefined] : ['full-session'])
  },
)

it.each(['missing', 'different-session', 'accepted', 'tool', 'busy'] as const)(
  'recovers a missing session only before acceptance with exact ownership: %s',
  async (mode) => {
    const calls: AgentRun[] = []
    const fresh = vi.fn<(run: AgentRun) => Promise<AgentRun>>(async (run) => ({
      ...run,
      sessionId: undefined,
      prompt: 'Saved context',
    }))
    const adapter = recoverContext(
      {
        run: async (run) => {
          calls.push(run)
          if (!run.sessionId) {
            run.onText('Recovered')
            return
          }
          if (mode === 'accepted') run.onPromptAccepted?.()
          if (mode === 'tool') run.onEvent?.('tool.started', {})
          throw new Error(
            `Session ${mode === 'different-session' ? 'other' : run.sessionId} not found`,
          )
        },
      },
      fresh,
      () => mode === 'busy',
    )
    const failure = await adapter.run(input()).then(
      () => undefined,
      (error: unknown) => String(error),
    )
    expect(failure).toEqual(
      mode === 'missing'
        ? undefined
        : expect.stringContaining(mode === 'busy' ? 'background commands' : 'not found'),
    )
    expect(calls).toHaveLength(mode === 'missing' ? 2 : 1)
    expect(calls[1]?.sessionId).toBeUndefined()
    expect(calls[1]?.prompt).toBe(mode === 'missing' ? 'Saved context' : undefined)
    expect(fresh).toHaveBeenCalledTimes(mode === 'missing' ? 1 : 0)
  },
)
