import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import {
  attentionDetail,
  attentionPriority,
  needsInboxDecision,
  planAttentionBulkAction,
  projectAttentionInbox,
  projectBotHomeAttention,
  shouldIncludeTaskFinishedTurn,
  type AttentionBulkAction,
  type AttentionEntry,
  type AttentionKind,
} from './unified-attention-inbox.js'
import type { TaskMetadata } from './task-summary.js'

type LeanCase =
  | { case: 'priority'; kind: AttentionKind; expectedPriority: number; expectedBotHome: boolean }
  | {
      case: 'finished'
      status: string
      isChildOrWorker: boolean
      hasActiveRun: boolean
      expectedInclude: boolean
    }
  | {
      case: 'bulk'
      action: AttentionBulkAction
      isBot: boolean
      offline: boolean
      canAct: boolean
      expectedAllowed: boolean
    }

function sampleTask(overrides: Partial<TaskMetadata> = {}): TaskMetadata {
  return {
    id: 'task-1',
    repositoryId: 'repo-1',
    title: 'Sample thread',
    status: 'done',
    draft: '',
    files: [],
    createdAt: '2026-12-07T10:00:00.000Z',
    updatedAt: '2026-12-07T10:05:00.000Z',
    ...overrides,
  } as TaskMetadata
}

describe('AttentionInbox formal verification replay & projection', () => {
  it('shows failed work alongside passing pull checks and settles the thread only once', () => {
    const task = sampleTask({
      status: 'failed',
      pullStatus: { state: 'open', checks: 'passed', number: 42 } as TaskMetadata['pullStatus'],
    })
    const source = {
      runtimeId: 'computer',
      runtimeName: 'Computer',
      offline: false,
      tasks: [task],
      automations: [],
      runs: [],
    }
    const rows = projectAttentionInbox({ sources: [source] })
    expect(rows.map((row) => row.kind)).toEqual(['thread-failure', 'pr-ready'])
    expect(rows.filter((row) => needsInboxDecision(row.kind)).map((row) => row.kind)).toEqual([
      'thread-failure',
    ])
    const keys = rows.map((row) => row.key)
    expect(planAttentionBulkAction(rows, keys, 'settle').appliedKeys).toEqual(keys.slice(0, 1))
    expect(planAttentionBulkAction(rows, keys, 'mark-read').appliedKeys).toEqual(keys)
    expect(
      projectAttentionInbox({ sources: [{ ...source, tasks: [{ ...task, archived: true }] }] }),
    ).toEqual([])
  })

  it('says why a run failed and adds nothing that the kind already says', () => {
    const turn = (error?: string) => ({
      id: 'turn-1',
      status: 'failed',
      startedAt: '2026-12-07T10:00:00.000Z',
      ...(error ? { error } : {}),
    })
    const rows = (task: object) =>
      projectAttentionInbox({
        sources: [
          {
            runtimeId: 'computer',
            runtimeName: 'Computer',
            offline: false,
            tasks: [{ ...sampleTask(), ...task }],
            automations: [],
            runs: [],
          },
        ],
      }).map((row) => [row.subtitle, attentionDetail(row)])
    const error = 'Rate limit reached.\nTry again at 15:00.'
    const reason = 'Rate limit reached. Try again at 15:00.'
    // A client holds the turn itself. The runtime holds it in the history summary.
    for (const failed of [{ turns: [turn(error)] }, { history: { latestTurn: turn(error) } }])
      expect(rows({ status: 'failed', ...failed })).toEqual([[`Run failed · ${reason}`, reason]])
    expect(rows({ status: 'failed', turns: [turn()] })).toEqual([['Run failed', '']])
    expect(rows({ status: 'review', waitingForFeedback: true })).toEqual([
      ['Waiting for your feedback', ''],
    ])
    expect(rows({ status: 'review' })).toEqual([['Ready for review', 'Ready for review']])
  })

  it('matches every Lean golden case in verification/attention-inbox-cases.jsonl', () => {
    const file = resolve(
      import.meta.dirname,
      '../../../../verification/attention-inbox-cases.jsonl',
    )
    const cases = readFileSync(file, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as LeanCase)
    expect(cases.length).toBeGreaterThanOrEqual(60)

    for (const c of cases.filter((c) => c.case === 'priority')) {
      expect(attentionPriority(c.kind)).toBe(c.expectedPriority)
      expect(needsInboxDecision(c.kind)).toBe(c.expectedBotHome)
    }
    for (const c of cases.filter((c) => c.case === 'finished')) {
      expect(
        shouldIncludeTaskFinishedTurn({
          status: c.status,
          activeRunId: c.hasActiveRun ? 'run-1' : undefined,
          parentTaskId: c.isChildOrWorker ? 'parent-1' : undefined,
          unread: true,
        }),
      ).toBe(c.expectedInclude)
    }
    for (const c of cases.filter((c) => c.case === 'bulk')) {
      const entry: AttentionEntry = {
        key: 'rt:finished-turn:t1:rev1',
        runtimeId: 'rt',
        runtimeName: 'Mac',
        kind: 'finished-turn',
        entityId: 't1',
        revision: 'rev1',
        title: 'Item',
        subtitle: 'Sub',
        isBot: c.isBot,
        offline: c.offline,
        priority: 5,
        updatedAt: '2026-12-07T10:00:00.000Z',
        read: false,
        dismissed: false,
        canSettle: c.canAct,
        canSnooze: c.canAct,
      }
      const plan = planAttentionBulkAction([entry], [entry.key], c.action)
      expect(plan.appliedKeys.includes(entry.key)).toBe(c.expectedAllowed)
    }
  })

  it('projects unified workspace attention and strict Bot Home subset with revision-aware dismiss', () => {
    const bot = sampleTask({
      id: 'bot-1',
      title: 'Release Bot',
      bot: {
        role: 'Release manager',
        responsibilities: 'Track releases',
        state: 'active',
        revision: '00000000-0000-4000-8000-000000000001',
        createdAt: '2026-12-07T09:00:00.000Z',
        updatedAt: '2026-12-07T10:00:00.000Z',
      },
    })
    const worker = sampleTask({
      id: 'worker-1',
      title: 'CI Check Worker',
      delegation: {
        parentTaskId: 'bot-1',
        parentRunId: 'run-0',
        key: 'ci-check',
      },
      status: 'done',
    })
    const thread = sampleTask({ id: 'thread-1', title: 'Fix auth bug', status: 'done' })

    const input = {
      sources: [
        {
          runtimeId: 'rt-local',
          runtimeName: 'Local Mac',
          offline: false,
          tasks: [bot, worker, thread],
          automations: [],
          runs: [],
          pendingApprovals: [
            {
              id: 'appr-1',
              taskId: 'worker-1',
              title: 'Run deploy script',
              createdAt: '2026-12-07T10:10:00.000Z',
            },
          ],
          botItems: [
            {
              id: 'item-1',
              number: 1,
              botId: 'bot-1',
              title: 'Ship v2.1',
              status: 'needs-you',
              revision: 'rev-1',
              updatedAt: '2026-12-07T10:09:00.000Z',
              needsYou: { prompt: { ask: 'Cut tag now?' } },
            },
          ],
          accessRequests: [
            {
              id: 'acc-1',
              botId: 'bot-1',
              connector: 'slack',
              senderName: 'Alex',
              preview: 'Can you check build 42?',
              status: 'pending' as const,
              revision: 'acc-rev-1',
              createdAt: '2026-12-07T10:08:00.000Z',
            },
          ],
        },
      ],
    }

    const all = projectAttentionInbox(input)
    // Worker finished-turn is suppressed; top-level thread and bot finished-turns included
    expect(all.some((e) => e.entityId === 'worker-1' && e.kind === 'finished-turn')).toBe(false)
    expect(all[0]!.kind).toBe('approval')
    expect(all[0]!.botFamilyId).toBe('bot-1')

    const botHome = projectBotHomeAttention('bot-1', 'rt-local', input)
    expect(botHome.map((e) => e.kind)).toEqual(['approval', 'bot-item-decision', 'access-request'])
    // Strict subset check
    const allKeys = new Set(all.map((e) => e.key))
    for (const entry of botHome) expect(allKeys.has(entry.key)).toBe(true)

    // Dismiss rev-1 hides rev-1 but NOT rev-2
    const dismissedKey = botHome.find((e) => e.itemId === 'item-1')!.key
    const afterDismiss = projectBotHomeAttention('bot-1', 'rt-local', {
      ...input,
      dismissedKeys: [dismissedKey],
    })
    expect(afterDismiss.some((e) => e.itemId === 'item-1')).toBe(false)

    const rev2 = projectBotHomeAttention('bot-1', 'rt-local', {
      ...input,
      sources: [
        {
          ...input.sources[0]!,
          botItems: [{ ...input.sources[0]!.botItems![0]!, revision: 'rev-2' }],
        },
      ],
      dismissedKeys: [dismissedKey],
    })
    expect(rev2.some((e) => e.itemId === 'item-1')).toBe(true)

    // Bulk settle skips Bots
    const bulk = planAttentionBulkAction(
      all,
      all.map((e) => e.key),
      'settle',
    )
    expect(bulk.appliedKeys).toEqual(['rt-local:finished-turn:thread-1:2026-12-07T10:05:00.000Z'])
    expect(bulk.skippedReasons['rt-local:finished-turn:bot-1:2026-12-07T10:05:00.000Z']).toContain(
      'Bots cannot be settled',
    )
  })
})
