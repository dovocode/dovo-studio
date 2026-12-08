import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import {
  evaluateExternalTriggerTrust,
  formatExternalAttribution,
  type BotExternalTrustPolicy,
} from './bot-external-trust.js'
import { planBotRoomDispatches, type BotRoom, type BotRoomMemberAvailability } from './bot-rooms.js'

const sampleRoom: BotRoom = {
  id: '00000000-0000-4000-8000-000000000001',
  title: 'Release War Room',
  owningRuntimeId: 'rt-1',
  members: [
    {
      runtimeId: 'rt-1',
      botId: 'bot-a',
      displayName: 'CI Bot',
      addedAt: '2026-12-07T10:00:00.000Z',
    },
    {
      runtimeId: 'rt-2',
      botId: 'bot-b',
      displayName: 'Release Bot',
      addedAt: '2026-12-07T10:00:00.000Z',
    },
  ],
  revision: '00000000-0000-4000-8000-000000000002',
  createdAt: '2026-12-07T10:00:00.000Z',
  updatedAt: '2026-12-07T10:00:00.000Z',
}

describe('BotRooms & ExternalTrustGate Lean 4 formal verification replay', () => {
  it('matches every Lean golden case in verification/bot-rooms-cases.jsonl', () => {
    const file = resolve(import.meta.dirname, '../../../../verification/bot-rooms-cases.jsonl')
    const cases = readFileSync(file, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as Record<string, unknown>)

    for (const c of cases) {
      if (c.case === 'post') {
        const plan = planBotRoomDispatches({
          room: sampleRoom,
          isOwnerPost: Boolean(c.isOwner),
          mutationId: 'mut-1',
          existingMutationIds: c.duplicate ? new Set(['mut-1']) : new Set(),
          mentionedBotIds: ['bot-a'],
          mentionDepth: Number(c.depth),
          memberAvailability: () => 'active',
        })
        const gate = !plan.accepted
          ? 'rejectedNonOwner'
          : plan.duplicateMutation
            ? 'duplicateSkipped'
            : plan.depthExceeded
              ? 'depthCapped'
              : 'dispatchAllowed'
        expect(gate).toBe(c.expectedGate)
      } else {
        const plan = planBotRoomDispatches({
          room: sampleRoom,
          isOwnerPost: true,
          existingMutationIds: new Set(),
          mentionedBotIds: ['bot-a'],
          mentionDepth: 0,
          memberAvailability: () => c.state as BotRoomMemberAvailability,
        })
        expect(plan.dispatches[0]!.status).toBe(c.expectedOutcome)
      }
    }
  })

  it('matches every Lean golden case in verification/external-trust-gate-cases.jsonl', () => {
    const file = resolve(
      import.meta.dirname,
      '../../../../verification/external-trust-gate-cases.jsonl',
    )
    const cases = readFileSync(file, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as Record<string, unknown>)

    for (const c of cases) {
      if (c.case !== 'sender') continue
      const policy: BotExternalTrustPolicy = {
        mode: c.mode as 'owner-only' | 'allowlist',
        allowedSenders: c.onAllowlist
          ? [
              {
                connector: 'slack-socket',
                externalUserId: 'U123',
                displayName: 'Alex',
                executionMode: 'review-first',
                addedAt: '2026-12-07T10:00:00.000Z',
              },
            ]
          : [],
      }
      const res = evaluateExternalTriggerTrust({
        policy,
        connector: 'slack-socket',
        externalUserId: 'U123',
        isOwner: Boolean(c.isOwner),
        hasExistingPendingRequest: Boolean(c.hasPending),
      })
      const actual = res.allowed
        ? 'allow'
        : res.queueAccessRequest
          ? 'queueAccessRequest'
          : 'dropAlreadyPending'
      expect(actual).toBe(c.expected)
    }

    expect(formatExternalAttribution('Alex', 'CI Bot', 'dovo://thread/123')).toBe(
      'asked by Alex via CI Bot · dovo://thread/123',
    )
  })
})
