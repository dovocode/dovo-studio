import { describe, expect, it } from 'vite-plus/test'
import {
  SCRATCH_PROJECT_ID,
  classifyBotWorkerOutcome,
  shouldBubbleBotThreadToInbox,
} from '@dovo/protocol'
import { openDatabase } from './storage/database.js'
import { WorkspaceStore } from './storage/workspace.js'
import { LeapfrogStore } from './runtime-leapfrog.js'
import { BotIntelligenceStore } from './runtime-bot-intelligence.js'
import type { Services } from './services.js'

function createBotHarness() {
  const db = openDatabase(':memory:')
  const store = new WorkspaceStore(db)
  const leapfrog = new LeapfrogStore(db)
  const botIntelligence = new BotIntelligenceStore(db)
  const now = new Date().toISOString()

  store.update((w) => ({
    ...w,
    repositories: [
      { id: 'repo-web', name: 'dovo-web', path: '/tmp/dovo-web', branch: 'main' },
      { id: 'repo-api', name: 'payments-api', path: '/tmp/payments-api', branch: 'main' },
    ],
    agents: [
      {
        id: 'agent-scout',
        name: 'Scout Haiku',
        provider: 'claude',
        model: 'claude-haiku-4-5',
        permission: 'read-only',
        instructions: '',
        endpoint: '',
      },
      {
        id: 'agent-closer',
        name: 'Closer Opus',
        provider: 'codex',
        model: 'gpt-6-sol',
        permission: 'workspace-write',
        instructions: '',
        endpoint: '',
      },
    ],
    tasks: [
      {
        id: 'bot-ci',
        title: 'CI Sheriff',
        repositoryId: SCRATCH_PROJECT_ID,
        agentId: 'agent-scout',
        execution: 'main',
        status: 'draft',
        draft: '',
        example: false,
        messages: [],
        files: [],
        createdAt: now,
        updatedAt: now,
        bot: {
          role: 'CI Monitor',
          responsibilities: 'Watch failing pipelines and propose minimal fixes.',
          state: 'active',
          revision: '00000000-0000-0000-0000-000000000000',
          createdAt: now,
          updatedAt: now,
        },
      },
      {
        id: 'recent-fail',
        title: 'Broken checkout test',
        repositoryId: 'repo-web',
        agentId: 'agent-closer',
        execution: 'worktree',
        status: 'failed',
        draft: '',
        example: false,
        messages: [],
        files: [{ path: 'checkout.test.ts', before: 'a', after: 'b', viewed: false }],
        createdAt: now,
        updatedAt: now,
      },
    ],
  }))

  const s = { store, leapfrog, botIntelligence } as unknown as Services
  return { s, store, botIntelligence }
}

describe('BotIntelligenceStore — Smart Bots & Smart Bot-Started Threads', () => {
  it('1. skips unchanged signal polls at zero tokens and wakes when state changes', () => {
    const { botIntelligence } = createBotHarness()
    const first = botIntelligence.checkSignalGate('bot-ci', {
      repoHeads: { 'repo-web': 'abc12345' },
      openPrStates: { 'pr-42': 'pending' },
    })
    expect(first.changed).toBe(true)
    expect(first.wakesAllowed).toBe(1)
    expect(first.quietSkips).toBe(0)

    const quiet = botIntelligence.checkSignalGate('bot-ci', {
      repoHeads: { 'repo-web': 'abc12345' },
      openPrStates: { 'pr-42': 'pending' },
    })
    expect(quiet.changed).toBe(false)
    expect(quiet.quietSkips).toBe(1)
    expect(quiet.wakesAllowed).toBe(1)

    const changed = botIntelligence.checkSignalGate('bot-ci', {
      repoHeads: { 'repo-web': 'abc12345' },
      openPrStates: { 'pr-42': 'failed' },
    })
    expect(changed.changed).toBe(true)
    expect(changed.changes.some((c) => c.includes('pr-42'))).toBe(true)
    expect(changed.wakesAllowed).toBe(2)
  })

  it('2. configures Scout/Closer tiers and escalates a Bot thread to Closer reversibly', () => {
    const { s, botIntelligence } = createBotHarness()
    const tier = botIntelligence.setTierConfig('bot-ci', {
      scoutAgentId: 'agent-scout',
      closerAgentId: 'agent-closer',
    })
    expect(tier.scoutAgentId).toBe('agent-scout')
    expect(tier.closerAgentId).toBe('agent-closer')

    const started = botIntelligence.startOrReuseBotThread(s, {
      botId: 'bot-ci',
      subjectKey: 'pr:payments-api#88',
      title: 'Fix flaky stripe webhook in payments-api',
      prompt: 'Investigate webhook timeout in payments-api.',
    })
    expect(started.reused).toBe(false)
    expect(started.repositoryId).toBe('repo-api')
    expect(s.store.task(started.taskId).agentId).toBe('agent-scout')

    const escalated = botIntelligence.escalateBotThreadToCloser(
      s,
      started.taskId,
      'Needs code patch',
    )
    expect(escalated.record.toAgentId).toBe('agent-closer')
    expect(s.store.task(started.taskId).agentId).toBe('agent-closer')
  })

  it('3. tracks Autonomy Ladder streaks and suggests Earned Trust Promotion after 5 approvals', () => {
    const { botIntelligence } = createBotHarness()
    botIntelligence.setAutonomyPolicy('bot-ci', 'fix_ci', 'suggest')
    for (let i = 0; i < 4; i++) {
      const res = botIntelligence.recordAutonomyOutcome('bot-ci', 'fix_ci', true)
      expect(res.promotionCandidate).toBeNull()
    }
    const fifth = botIntelligence.recordAutonomyOutcome('bot-ci', 'fix_ci', true)
    expect(fifth.promotionCandidate).not.toBeNull()
    expect(fifth.promotionCandidate?.recommendedLevel).toBe('draft')

    const rejected = botIntelligence.recordAutonomyOutcome('bot-ci', 'fix_ci', false)
    expect(rejected.policy.consecutiveApprovals).toBe(0)
    expect(rejected.promotionCandidate).toBeNull()
  })

  it('4. turns Dismiss reasons into learned policy rules and flags high dismiss rates on Scorecard', () => {
    const { botIntelligence } = createBotHarness()
    botIntelligence.recordFeedback('bot-ci', { outcome: 'accepted', costUsd: 0.04 })
    for (let i = 0; i < 4; i++) {
      const res = botIntelligence.recordFeedback('bot-ci', {
        outcome: 'dismissed',
        reason: 'too-noisy',
        context: 'Ignore lockfile-only PRs',
        costUsd: 0.02,
      })
      expect(res.learnedRule).toContain('Ignore lockfile-only PRs')
    }
    const scorecard = botIntelligence.getScorecard('bot-ci')
    expect(scorecard.accepted).toBe(1)
    expect(scorecard.dismissed).toBe(4)
    expect(scorecard.autoThrottleRecommended).toBe(true)

    const world = botIntelligence.listWorldState('bot-ci')
    expect(world.some((entry) => entry.key === 'feedback:too-noisy')).toBe(true)
  })

  it('5. sweeps expired World-State entries and injects a compact <1 KB header', () => {
    const { botIntelligence } = createBotHarness()
    botIntelligence.upsertWorldState('bot-ci', {
      key: 'active-incident',
      value: 'Payments deploy frozen until Friday',
      category: 'world-state',
      expiresAt: '2099-01-01T00:00:00Z',
    })
    botIntelligence.upsertWorldState('bot-ci', {
      key: 'stale-cursor',
      value: 'old-event-id',
      category: 'cursor',
      expiresAt: '2020-01-01T00:00:00Z',
    })

    const swept = botIntelligence.sweepExpiredWorldState('bot-ci')
    expect(swept.removedKeys).toEqual(['stale-cursor'])
    expect(swept.remainingCount).toBe(1)

    const header = botIntelligence.worldStateHeader('bot-ci')
    expect(header).toContain('active-incident')
    expect(header).not.toContain('stale-cursor')
    expect(header.length).toBeLessThan(1024)
  })

  it('6. enforces typed Bot-to-Bot handoff hop limits, rejects self-handoffs, and persists Room Blackboard', () => {
    const { botIntelligence } = createBotHarness()
    expect(() =>
      botIntelligence.createTypedHandoff({
        fromBotId: 'bot-ci',
        toBotId: 'bot-ci',
        summary: 'Loop to self',
      }),
    ).toThrow(/itself/)

    const hop1 = botIntelligence.createTypedHandoff({
      fromBotId: 'bot-ci',
      toBotId: 'bot-release',
      subjectKey: 'pr:42',
      blastRadius: 'medium',
      summary: 'CI fixed; ready for release check',
    })
    expect(hop1.hopCount).toBe(1)

    expect(() =>
      botIntelligence.createTypedHandoff({
        fromBotId: 'bot-ci',
        toBotId: 'bot-release',
        summary: 'Too many hops',
        hopCount: 3,
      }),
    ).toThrow(/hop limit/)

    const board = botIntelligence.setRoomBlackboard('room-eng', 'release-freeze', 'active')
    expect(board['release-freeze']).toBe('active')
    const cleared = botIntelligence.setRoomBlackboard('room-eng', 'release-freeze', null)
    expect(cleared['release-freeze']).toBeUndefined()
  })

  it('7 & 8. deduplicates Bot-started threads by subjectKey, adopts/reverts cleanly, rolls up quiet runs, and simulates 24h', () => {
    const { s, store, botIntelligence } = createBotHarness()
    const first = botIntelligence.startOrReuseBotThread(s, {
      botId: 'bot-ci',
      subjectKey: 'ci:dovo-web#99',
      title: 'Triage dovo-web build failure',
      prompt: 'Check logs for build #99',
    })
    const second = botIntelligence.startOrReuseBotThread(s, {
      botId: 'bot-ci',
      subjectKey: 'ci:dovo-web#99',
      title: 'Triage dovo-web build failure',
      prompt: 'Build #100 failed with the same error',
    })
    expect(second.reused).toBe(true)
    expect(second.taskId).toBe(first.taskId)
    expect(store.task(first.taskId).messages).toHaveLength(2)

    // Quiet vs actionable classification
    const quietWorker = store.task(first.taskId)
    expect(classifyBotWorkerOutcome(quietWorker)).toBe('quiet')
    expect(shouldBubbleBotThreadToInbox(quietWorker)).toBe(false)

    // Reversible adoption
    const adopted = botIntelligence.adoptBotThread(s, first.taskId)
    expect(adopted.adopted).toBe(true)
    expect(store.task(first.taskId).botJob).toBeUndefined()

    const reverted = botIntelligence.revertAdoptBotThread(s, first.taskId)
    expect(reverted.reverted).toBe(true)
    expect(store.task(first.taskId).botJob?.botId).toBe('bot-ci')

    // Mark quiet run settled and roll up
    store.updateTask(first.taskId, (t) => ({ ...t, status: 'done' }))
    const rollup = botIntelligence.rollupQuietBotRuns(s, 'bot-ci', true)
    expect(rollup.quietCount).toBe(1)
    expect(rollup.archivedCount).toBe(1)
    expect(store.task(first.taskId).archived).toBe(true)

    // 24h dry-run simulation
    const sim = botIntelligence.simulateBotLast24h(s, 'bot-ci')
    expect(sim.wouldWake).toBeGreaterThanOrEqual(1)
    expect(sim.quietPollsSkipped + sim.wouldWake).toBe(24)
  })

  it('keeps the adoption record when reverting fails, so a retry succeeds', () => {
    const { s, store, botIntelligence } = createBotHarness()
    const { taskId } = botIntelligence.startOrReuseBotThread(s, {
      botId: 'bot-ci',
      title: 'Triage',
      prompt: 'Check logs',
    })
    botIntelligence.adoptBotThread(s, taskId)
    const updateTask = store.updateTask.bind(store)
    store.updateTask = () => {
      throw new Error('disk full')
    }
    expect(() => botIntelligence.revertAdoptBotThread(s, taskId)).toThrow('disk full')
    store.updateTask = updateTask
    expect(botIntelligence.revertAdoptBotThread(s, taskId).reverted).toBe(true)
    expect(store.task(taskId).botJob?.botId).toBe('bot-ci')
  })

  it('9. enforces Bot Room membership, cross-Bot write isolation, world_state summary fallback, and target Bot validation in runMcpTool', () => {
    const { s, botIntelligence } = createBotHarness()
    const rooms = new Map([
      [
        'room-alpha',
        {
          id: 'room-alpha',
          title: 'Alpha Room',
          members: [{ botId: 'bot-ci', runtimeId: 'local', displayName: 'CI Bot' }],
          archivedAt: undefined,
        },
      ],
    ])
    const scopedService = {
      ...s,
      botRooms: { get: (id: string) => rooms.get(id) },
      activity: { add: () => {} },
    } as unknown as Services

    // world_state_set accepts summary as documented in MCP tool description
    const ws = botIntelligence.runMcpTool(scopedService, 'bot-ci', {
      action: 'world_state_set',
      key: 'deploy-window',
      summary: 'Frozen until Monday',
    }) as { key: string; value: string }
    expect(ws).toMatchObject({ key: 'deploy-window', value: 'Frozen until Monday' })

    // Cross-Bot mutation is blocked with 403
    expect(() =>
      botIntelligence.runMcpTool(scopedService, 'bot-ci', {
        action: 'autonomy_set',
        botId: 'bot-other',
        actionKind: 'fix_ci',
        level: 'auto-act',
      }),
    ).toThrow(/OUTSIDE_SCOPE/)

    // Room blackboard requires membership
    const board = botIntelligence.runMcpTool(scopedService, 'bot-ci', {
      action: 'room_blackboard_set',
      roomId: 'room-alpha',
      key: 'status',
      value: 'green',
    }) as { entries: Record<string, string> }
    expect(board.entries.status).toBe('green')

    // Non-member task cannot read or write the room blackboard
    const strangerTaskId = 'stranger-task'
    s.store.update((w) => ({
      ...w,
      tasks: [
        ...w.tasks,
        {
          id: strangerTaskId,
          title: 'Stranger',
          repositoryId: 'repo-1',
          agentId: 'agent-1',
          execution: 'main',
          status: 'done',
          draft: '',
          example: false,
          messages: [],
          files: [],
          createdAt: '2026-12-11T20:00:00Z',
          updatedAt: '2026-12-11T20:00:00Z',
        },
      ],
    }))
    expect(() =>
      botIntelligence.runMcpTool(scopedService, strangerTaskId, {
        action: 'room_blackboard_get',
        roomId: 'room-alpha',
      }),
    ).toThrow(/OUTSIDE_SCOPE/)

    // typed_handoff validates target Bot exists
    expect(() =>
      botIntelligence.runMcpTool(scopedService, 'bot-ci', {
        action: 'typed_handoff',
        toBotId: 'nonexistent-bot',
        summary: 'Please check',
      }),
    ).toThrow(/not found/)

    // world_state_set validates expiresAt ISO timestamp
    expect(() =>
      botIntelligence.runMcpTool(scopedService, 'bot-ci', {
        action: 'world_state_set',
        key: 'k1',
        value: 'v1',
        expiresAt: 'not-a-timestamp',
      }),
    ).toThrow(/Invalid ISO timestamp/)

    // room_blackboard_set accepts summary fallback
    const boardSummary = botIntelligence.runMcpTool(scopedService, 'bot-ci', {
      action: 'room_blackboard_set',
      roomId: 'room-alpha',
      key: 'note',
      summary: 'All builds green',
    }) as { entries: Record<string, string> }
    expect(boardSummary.entries.note).toBe('All builds green')

    // typed_handoff rejects paused Bots and tracks chained hop count across MCP calls
    const now = new Date().toISOString()
    s.store.update((w) => ({
      ...w,
      tasks: [
        ...w.tasks,
        {
          id: 'bot-paused',
          title: 'Paused Bot',
          repositoryId: SCRATCH_PROJECT_ID,
          agentId: 'agent-scout',
          execution: 'main',
          status: 'draft',
          draft: '',
          example: false,
          messages: [],
          files: [],
          createdAt: now,
          updatedAt: now,
          bot: {
            role: 'Paused',
            responsibilities: 'Paused',
            state: 'paused',
            revision: '00000000-0000-0000-0000-000000000000',
            createdAt: now,
            updatedAt: now,
          },
        },
        {
          id: 'bot-b',
          title: 'Bot B',
          repositoryId: SCRATCH_PROJECT_ID,
          agentId: 'agent-scout',
          execution: 'main',
          status: 'draft',
          draft: '',
          example: false,
          messages: [],
          files: [],
          createdAt: now,
          updatedAt: now,
          bot: {
            role: 'Helper B',
            responsibilities: 'Help',
            state: 'active',
            revision: '00000000-0000-0000-0000-000000000000',
            createdAt: now,
            updatedAt: now,
          },
        },
      ],
    }))
    expect(() =>
      botIntelligence.runMcpTool(scopedService, 'bot-ci', {
        action: 'typed_handoff',
        toBotId: 'bot-paused',
        summary: 'Please check',
      }),
    ).toThrow(/paused/)

    const hop1 = botIntelligence.runMcpTool(scopedService, 'bot-ci', {
      action: 'typed_handoff',
      toBotId: 'bot-b',
      taskId: 'recent-fail',
      summary: 'Hop 1',
    }) as { hopCount: number }
    expect(hop1.hopCount).toBe(1)
    const hop2 = botIntelligence.runMcpTool(scopedService, 'bot-b', {
      action: 'typed_handoff',
      toBotId: 'bot-ci',
      taskId: 'recent-fail',
      summary: 'Hop 2',
    }) as { hopCount: number }
    expect(hop2.hopCount).toBe(2)
    const hop3 = botIntelligence.runMcpTool(scopedService, 'bot-ci', {
      action: 'typed_handoff',
      toBotId: 'bot-b',
      taskId: 'recent-fail',
      summary: 'Hop 3',
    }) as { hopCount: number }
    expect(hop3.hopCount).toBe(3)
    expect(() =>
      botIntelligence.runMcpTool(scopedService, 'bot-b', {
        action: 'typed_handoff',
        toBotId: 'bot-ci',
        taskId: 'recent-fail',
        summary: 'Hop 4 should trip circuit breaker',
      }),
    ).toThrow(/hop limit/i)

    // adopt_thread validates unknown repositoryId
    expect(() =>
      botIntelligence.runMcpTool(scopedService, 'bot-ci', {
        action: 'adopt_thread',
        repositoryId: 'missing-repo',
      }),
    ).toThrow(/not found/)
  })
})

it('can escalate to a built-in Closer without saved agents', () => {
  const { s, store, botIntelligence } = createBotHarness()
  store.update((w) => ({
    ...w,
    agents: [],
    tasks: [
      {
        ...store.task('recent-fail'),
        id: 'new-task',
        agentId: 'dovo:claude',
        bot: undefined,
        status: 'draft',
      },
    ],
  }))
  botIntelligence.escalateBotThreadToCloser(s, 'new-task')
  expect(store.task('new-task').harness?.provider).toBe('codex')
})
