import { describe, expect, it } from 'vite-plus/test'
import { mergeFirstReplyMessages, resolveFirstReplyStatus } from './first-reply-status'

describe('delayed first reply status inside chat (#8)', () => {
  it('progresses quietly through saved locally, accepted, waiting for history, waiting for agent, and clears on reply', () => {
    // 1. POST is held locally: saved locally, no refresh button, never resends.
    const held = resolveFirstReplyStatus({
      computerName: 'Mac Studio',
      hasPendingLocalPrompt: true,
      postInFlight: true,
      acceptedByComputer: false,
      hasHostedSummary: false,
      detailLoaded: false,
      messageCount: 0,
      hasAssistantReply: false,
    })
    expect(held).toEqual({
      phase: 'saved-locally',
      label: 'Saved locally',
      canRefreshConversation: false,
      resendsPrompt: false,
    })

    // 2. Accepted by named computer, detail not arrived yet: offers Refresh conversation (read-only).
    const accepted = resolveFirstReplyStatus({
      computerName: 'Mac Studio',
      hasPendingLocalPrompt: true,
      postInFlight: false,
      acceptedByComputer: true,
      hasHostedSummary: false,
      detailLoaded: false,
      messageCount: 0,
      hasAssistantReply: false,
    })
    expect(accepted).toEqual({
      phase: 'accepted-by-computer',
      label: 'Accepted by Mac Studio',
      canRefreshConversation: true,
      resendsPrompt: false,
    })

    // 3. Summary published on computer while history detail is still delayed.
    const waitingHistory = resolveFirstReplyStatus({
      computerName: 'Mac Studio',
      hasPendingLocalPrompt: true,
      postInFlight: false,
      acceptedByComputer: true,
      hasHostedSummary: true,
      detailLoaded: false,
      messageCount: 0,
      hasAssistantReply: false,
    })
    expect(waitingHistory).toEqual({
      phase: 'waiting-for-history',
      label: 'Waiting for history from Mac Studio',
      canRefreshConversation: true,
      resendsPrompt: false,
    })

    // 4. History arrived with user prompt, waiting for agent reply.
    const waitingAgent = resolveFirstReplyStatus({
      computerName: 'Mac Studio',
      hasPendingLocalPrompt: false,
      postInFlight: false,
      acceptedByComputer: true,
      hasHostedSummary: true,
      detailLoaded: true,
      messageCount: 1,
      hasAssistantReply: false,
    })
    expect(waitingAgent).toEqual({
      phase: 'waiting-for-agent',
      label: 'Waiting for agent on Mac Studio',
      canRefreshConversation: false,
      resendsPrompt: false,
    })

    // 5. Reconnect delivers reply once in place without duplicating the prompt.
    const merged = mergeFirstReplyMessages(
      [{ id: 'prompt-1', role: 'user' }],
      [
        { id: 'prompt-1', role: 'user' },
        { id: 'reply-1', role: 'assistant' },
      ],
    )
    expect(merged.map((m) => m.id)).toEqual(['prompt-1', 'reply-1'])

    const done = resolveFirstReplyStatus({
      computerName: 'Mac Studio',
      hasPendingLocalPrompt: false,
      postInFlight: false,
      acceptedByComputer: true,
      hasHostedSummary: true,
      detailLoaded: true,
      messageCount: 2,
      hasAssistantReply: true,
    })
    expect(done).toBeNull()
  })
})
