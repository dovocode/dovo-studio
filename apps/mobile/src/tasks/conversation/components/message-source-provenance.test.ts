import type { MessageSource } from '@dovo/protocol'
import { describe, expect, it } from 'vite-plus/test'
import {
  compactMessageSenderLine,
  resolveForwardedSourceNavigation,
} from './message-source-provenance'

describe('forwarded instruction provenance (#44)', () => {
  it('never sends a local link to another computer after the original pairing is replaced', () => {
    const source: MessageSource = {
      kind: 'thread',
      runtimeId: 'local',
      runtimeIdentity: 'previous',
      threadId: 'same-id',
      title: 'Review',
    }
    const context = {
      activeId: 'mac',
      profiles: [{ id: 'mac', connection: { runtimeId: 'new' } }],
      overviews: [{ profile: { id: 'mac' }, snapshot: { runtimeId: 'previous' } }],
    }
    expect(resolveForwardedSourceNavigation(source, context)).toMatchObject({
      allowed: false,
      reason: 'computer-unavailable',
    })
    expect(
      resolveForwardedSourceNavigation(source, {
        ...context,
        profiles: [...context.profiles, { id: 'repaired', connection: { runtimeId: 'previous' } }],
      }),
    ).toMatchObject({ allowed: true, ownerRuntimeId: 'repaired' })
  })
  it('keeps identical text from two Bots and a typed user distinct across restart and navigates only when permitted', () => {
    const botA: MessageSource = {
      kind: 'thread',
      runtimeId: 'host-a',
      runtimeIdentity: 'rt-a',
      threadId: 'bot-a-thread',
      messageId: 'msg-a-10',
      senderKind: 'bot',
      title: 'Release Bot',
      computerName: 'Mac Studio',
    }
    const botB: MessageSource = {
      kind: 'thread',
      runtimeId: 'host-b',
      runtimeIdentity: 'rt-b',
      threadId: 'bot-b-thread',
      messageId: 'msg-b-42',
      senderKind: 'bot',
      title: 'QA Bot',
      computerName: 'Linux CI',
    }
    const user: MessageSource = { kind: 'user' }

    // Simulate persisting queue/history entries across app restart.
    const persisted = JSON.stringify([
      { id: '1', text: 'Ship build 42', source: botA },
      { id: '2', text: 'Ship build 42', source: botB },
      { id: '3', text: 'Ship build 42', source: user },
    ])
    const restored = JSON.parse(persisted) as Array<{
      id: string
      text: string
      source: MessageSource
    }>

    const labels = restored.map((entry) => compactMessageSenderLine(entry.source))
    expect(labels).toEqual([
      'Forwarded from Bot · Release Bot (Mac Studio)',
      'Forwarded from Bot · QA Bot (Linux CI)',
      'You',
    ])
    // Opening source thread + message succeeds when paired and accessible.
    const allowed = resolveForwardedSourceNavigation(restored[0]!.source, {
      activeId: 'host-a',
      profiles: [{ id: 'host-a', connection: { runtimeId: 'rt-a' } }],
      overviews: [],
      canAccessThread: (_owner, threadId) => threadId === 'bot-a-thread',
    })
    expect(allowed).toEqual({
      allowed: true,
      ownerRuntimeId: 'host-a',
      threadId: 'bot-a-thread',
      messageId: 'msg-a-10',
      runtimeIdentity: 'rt-a',
    })

    // Access denied blocks opening the source thread.
    const denied = resolveForwardedSourceNavigation(restored[0]!.source, {
      activeId: 'host-a',
      profiles: [{ id: 'host-a', connection: { runtimeId: 'rt-a' } }],
      overviews: [],
      canAccessThread: () => false,
    })
    expect(denied).toMatchObject({ allowed: false, reason: 'access-denied' })
  })
})
