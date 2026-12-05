import { describe, expect, it } from 'vite-plus/test'
import {
  attentionInboxCounts,
  buildAttentionInbox,
  filterAttentionInbox,
} from './attention-inbox.js'
import type { RuntimeOverview } from '../runtime/connection/runtime-fleet.js'

const now = Date.parse('2026-12-05T18:00:00.000Z')

function overview(
  overrides: Partial<NonNullable<RuntimeOverview['snapshot']>> = {},
): RuntimeOverview {
  return {
    profile: {
      id: 'rt-1',
      name: 'Mac Studio',
      connection: { address: 'http://127.0.0.1:4000', token: 'tok' },
    } as RuntimeOverview['profile'],
    connected: true,
    snapshot: {
      runtimeId: 'rt-1',
      approvals: [],
      questions: [],
      runs: [],
      workspace: {
        version: 1,
        runtimeAddress: 'http://127.0.0.1:4000',
        repositories: [],
        agents: [],
        automations: [],
        tasks: [],
      },
      ...overrides,
    } as unknown as NonNullable<RuntimeOverview['snapshot']>,
  } as RuntimeOverview
}

describe('attention-inbox', () => {
  it('prioritizes approvals, questions, CI failures, bot wake-ups, ready PRs, and unread reviews', () => {
    const entry = overview({
      approvals: [
        {
          id: 'apr-1',
          taskId: 't-1',
          title: 'Run pnpm test',
          detail: 'bash',
          createdAt: '2026-12-05T17:55:00.000Z',
        } as never,
      ],
      questions: [
        {
          id: 'q-1',
          taskId: 't-1',
          prompt: {
            title: 'Choose target branch',
            questions: [{ id: 'f1', header: 'Branch', question: 'Which branch?' }],
          },
          createdAt: '2026-12-05T17:56:00.000Z',
        } as never,
      ],
      workspace: {
        version: 1,
        runtimeAddress: 'http://127.0.0.1:4000',
        repositories: [],
        agents: [],
        automations: [],
        tasks: [
          {
            id: 't-1',
            title: 'Fix auth bug',
            status: 'running',
            createdAt: '2026-12-05T17:00:00.000Z',
            lastActivityAt: '2026-12-05T17:50:00.000Z',
            pullStatus: { state: 'open', checks: 'failed', number: 42 },
          },
          {
            id: 't-ci',
            title: 'Broken CI thread',
            status: 'review',
            createdAt: '2026-12-05T17:00:00.000Z',
            lastActivityAt: '2026-12-05T17:45:00.000Z',
            pullStatus: {
              state: 'open',
              checks: 'failed',
              failedChecks: ['check', 'browser (0)'],
              number: 43,
            },
          },
          {
            id: 't-bot',
            title: 'Inbox Assistant',
            status: 'failed',
            createdAt: '2026-12-05T16:00:00.000Z',
            lastActivityAt: '2026-12-05T17:58:00.000Z',
            history: {
              latestTurn: {
                id: 'turn-bot-1',
                status: 'failed',
                completedAt: '2026-12-05T17:58:00.000Z',
              },
            },
            bot: {
              role: 'Inbox',
              responsibilities: '',
              state: 'active',
              revision: '00000000-0000-4000-8000-000000000001',
              createdAt: '2026-12-05T16:00:00.000Z',
              updatedAt: '2026-12-05T16:00:00.000Z',
              wakeups: [
                {
                  id: 'w-1',
                  name: 'Morning check',
                  prompt: 'Check mail',
                  schedule: { kind: 'cron', expression: '0 8 * * *', timeZone: 'UTC' },
                  enabled: true,
                  createdAt: '2026-12-05T16:00:00.000Z',
                  updatedAt: '2026-12-05T16:00:00.000Z',
                  lastFiredAt: '2026-12-05T17:57:00.000Z',
                },
              ],
            },
          },
          {
            id: 't-bot-done',
            title: 'Finished Bot automation worker',
            status: 'review',
            createdAt: '2026-12-05T16:00:00.000Z',
            lastActivityAt: '2026-12-05T17:59:00.000Z',
            history: {
              latestTurn: {
                id: 'turn-bot-done',
                status: 'completed',
                completedAt: '2026-12-05T17:59:00.000Z',
              },
            },
            botJob: { botId: 't-bot', runId: 'run-1' },
          },
          {
            id: 't-bot-coord-done',
            title: 'Finished Bot coordinator',
            status: 'review',
            createdAt: '2026-12-05T16:00:00.000Z',
            lastActivityAt: '2026-12-05T17:59:00.000Z',
            history: {
              latestTurn: {
                id: 'turn-bot-coord-done',
                status: 'completed',
                completedAt: '2026-12-05T17:59:00.000Z',
              },
            },
            bot: {
              role: 'Reporter',
              responsibilities: '',
              state: 'active',
              revision: '00000000-0000-4000-8000-000000000002',
              createdAt: '2026-12-05T16:00:00.000Z',
              updatedAt: '2026-12-05T16:00:00.000Z',
              wakeups: [
                {
                  id: 'w-2',
                  name: 'Hourly digest',
                  prompt: 'Summarize',
                  schedule: { kind: 'cron', expression: '0 * * * *', timeZone: 'UTC' },
                  enabled: true,
                  createdAt: '2026-12-05T16:00:00.000Z',
                  updatedAt: '2026-12-05T16:00:00.000Z',
                  lastFiredAt: '2026-12-05T17:58:00.000Z',
                },
              ],
            },
          },
          {
            id: 't-pr',
            title: 'Refactor sidebar',
            status: 'review',
            createdAt: '2026-12-05T15:00:00.000Z',
            lastActivityAt: '2026-12-05T17:40:00.000Z',
            history: {
              latestTurn: {
                id: 'turn-pr-1',
                status: 'completed',
                completedAt: '2026-12-05T17:40:00.000Z',
              },
            },
            pullStatus: { state: 'open', checks: 'passed', number: 55, draft: false },
          },
          {
            id: 't-snoozed',
            title: 'Snoozed task',
            status: 'failed',
            snoozedUntil: '2026-12-05T20:00:00.000Z',
            createdAt: '2026-12-05T15:00:00.000Z',
          },
        ] as never[],
      },
    })

    const items = buildAttentionInbox([entry], now)
    expect(items.map((item) => item.kind)).toEqual([
      'approval',
      'question',
      'ci_failure',
      'bot_wakeup',
      'pr_ready',
      'review',
    ])
    expect(attentionInboxCounts(items)).toEqual({
      total: 6,
      blocking: 2,
      ciPr: 2,
      botsThreads: 2,
    })
    expect(filterAttentionInbox(items, 'blocking').map((item) => item.kind)).toEqual([
      'approval',
      'question',
    ])
    expect(filterAttentionInbox(items, 'ci_pr').map((item) => item.kind)).toEqual([
      'ci_failure',
      'pr_ready',
    ])
    expect(filterAttentionInbox(items, 'bots_threads').map((item) => item.kind)).toEqual([
      'bot_wakeup',
      'review',
    ])
  })
})
