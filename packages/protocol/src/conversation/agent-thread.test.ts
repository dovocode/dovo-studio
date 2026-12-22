import { describe, expect, it } from 'vite-plus/test'
import {
  agentThreadStatusLine,
  deriveAgentSubthreadBarState,
  formatWorkerStatusLabel,
  isAgentChannelMessage,
  parseMidTurnHandoff,
  projectLinkedAgentRuns,
  projectUserThread,
  shouldUseMidTurnFork,
  taskHasBackgroundCoordinators,
} from './agent-thread.js'
import { conversationPresentation } from './timeline.js'
import { taskTranscript } from '../tasks/task-transcript.js'
import { sharedThreadContent } from './encrypted-sharing.js'
import type { Task, TaskTurn } from '../workspace.js'

const baseTurn = (overrides: Partial<TaskTurn>): TaskTurn => ({
  id: 'turn-1',
  assistantId: 'a-1',
  agentId: 'dovo:claude',
  provider: 'claude',
  model: 'claude-fable-5-2',
  startedAt: '2026-12-20T10:00:00.000Z',
  status: 'completed',
  ...overrides,
})

describe('projectUserThread', () => {
  it('keeps normal user and settled assistant replies while hiding subagent wakeups and spawn filler', () => {
    const task: Pick<Task, 'messages' | 'turns'> = {
      messages: [
        { id: 'u-1', role: 'user', text: 'Implement offline drafts', turnId: 't-1' },
        {
          id: 'a-1',
          role: 'assistant',
          text: 'Spawning 2 subagents to audit schema and UI.',
          turnId: 't-1',
          audience: 'agent',
        },
        {
          id: 'sub-legacy',
          role: 'user',
          text: 'Dovo child result (schema audit)',
          subagentResultId: 'child-1',
        },
        {
          id: 'a-2',
          role: 'assistant',
          text: 'Got schema audit, waiting on UI subagent.',
          turnId: 't-2',
        },
        {
          id: 'u-2',
          role: 'user',
          text: 'Why SQLite instead of MMKV?',
          forkedMidTurn: true,
        },
        {
          id: 'a-fork',
          role: 'assistant',
          text: 'SQLite supports transactional queries for pending queues.',
          audience: 'user',
          forkedMidTurn: true,
        },
        {
          id: 'a-3',
          role: 'assistant',
          text: 'Offline drafts are implemented across 3 files and tests pass.',
          turnId: 't-3',
          audience: 'user',
        },
      ],
      turns: [
        baseTurn({ id: 't-1', assistantId: 'a-1', trigger: 'user', settled: false }),
        baseTurn({
          id: 't-2',
          assistantId: 'a-2',
          trigger: 'subagent',
          settled: false,
          checkpoint: {
            before: 'abc',
            after: 'def',
            files: [{ path: 'src/db.ts', before: '', after: 'x', viewed: false }],
            omitted: [],
          },
        }),
        baseTurn({ id: 't-3', assistantId: 'a-3', trigger: 'subagent', settled: true }),
      ],
    }

    const projected = projectUserThread(task)
    expect(projected.task.messages.map((m) => m.id)).toEqual(['u-1', 'u-2', 'a-fork', 'a-3'])
    expect(projected.hiddenAssistantCount).toBe(2)
    expect(projected.hiddenFileCount).toBe(1)
    expect(projected.hiddenTurnIds.has('t-1')).toBe(true)
    expect(projected.hiddenTurnIds.has('t-2')).toBe(true)
    expect(projected.hiddenTurnIds.has('t-3')).toBe(false)
  })

  it('preserves legacy conversations without audience or trigger metadata', () => {
    const task: Pick<Task, 'messages' | 'turns'> = {
      messages: [
        { id: 'u-1', role: 'user', text: 'Hello' },
        { id: 'a-1', role: 'assistant', text: 'Hi there' },
      ],
      turns: [baseTurn({ id: 't-1', assistantId: 'a-1' })],
    }

    const projected = projectUserThread(task)
    expect(projected.task).toBe(task)
    expect(projected.hiddenMessageIds.size).toBe(0)
  })

  it('excludes agent-lane messages from taskTranscript and sharedThreadContent by default', () => {
    const messages: Task['messages'] = [
      { id: 'u-1', role: 'user', text: 'Build feature' },
      { id: 'a-1', role: 'assistant', text: 'Internal wakeup', audience: 'agent' },
      { id: 'a-2', role: 'assistant', text: 'Final summary', audience: 'user' },
    ]

    expect(taskTranscript({ title: 'Demo', messages })).not.toContain('Internal wakeup')
    expect(taskTranscript({ title: 'Demo', messages })).toContain('Final summary')
    expect(taskTranscript({ title: 'Demo', messages }, { includeAgentLane: true })).toContain(
      'Internal wakeup',
    )
    expect(sharedThreadContent({ title: 'Demo', messages }).messages.map((m) => m.id)).toEqual([
      'u-1',
      'a-2',
    ])
  })

  it('treats unsettled subagent-triggered turns as agent-only even without audience tag', () => {
    expect(
      isAgentChannelMessage(
        { role: 'assistant' },
        { trigger: 'subagent', settled: false, status: 'running' },
      ),
    ).toBe(true)
    expect(
      isAgentChannelMessage(
        { role: 'assistant' },
        { trigger: 'subagent', settled: true, status: 'completed' },
      ),
    ).toBe(false)
  })

  it('formats a single consistent pair status line', () => {
    expect(agentThreadStatusLine({ working: true, activeSubagents: 3, fileCount: 7 })).toBe(
      'Working · 3 subagents · 7 files',
    )
    expect(
      agentThreadStatusLine({
        working: true,
        activeSubagents: 1,
        fileCount: 0,
        needsApproval: true,
      }),
    ).toBe('Needs approval')
    expect(
      agentThreadStatusLine({ working: false, activeSubagents: 0, fileCount: 4, status: 'review' }),
    ).toBe('Ready · 4 files')
  })

  it('keeps mid-turn forked Q&A visible as its own final reply ahead of a later settled turn', () => {
    const task: Pick<Task, 'messages' | 'turns'> = {
      turns: [
        {
          id: 't-3',
          runId: 'run-3',
          assistantId: 'a-final',
          agentId: 'a',
          provider: 'claude',
          model: 'claude-sonnet-4-6',
          status: 'completed',
          trigger: 'subagent',
          settled: true,
          startedAt: '2026-12-20T10:02:00Z',
          finishedAt: '2026-12-20T10:03:00Z',
        },
      ],
      messages: [
        { id: 'u-1', role: 'user', text: 'Redesign coupon row', createdAt: '2026-12-20T10:00:00Z' },
        {
          id: 'u-mid',
          role: 'user',
          forkedMidTurn: true,
          text: 'Does this break mobile promo codes?',
          createdAt: '2026-12-20T10:01:00Z',
        },
        {
          id: 'a-mid',
          role: 'assistant',
          forkedMidTurn: true,
          text: 'No — mobile promo codes stay untouched.',
          createdAt: '2026-12-20T10:01:05Z',
        },
        {
          id: 'a-final',
          turnId: 't-3',
          role: 'assistant',
          audience: 'user',
          text: 'Done — coupon row updated.',
          createdAt: '2026-12-20T10:03:00Z',
        },
      ],
    }
    const presentation = conversationPresentation(projectUserThread(task).task)
    expect(presentation.get('a-mid')?.final).toBe(true)
    expect(presentation.get('a-final')?.final).toBe(true)
    expect(presentation.get('a-mid')?.groupId).not.toBe(presentation.get('a-final')?.groupId)
  })

  it('tracks hidden orchestration anchors right after the triggering user prompt', () => {
    const task: Pick<Task, 'messages' | 'turns'> = {
      turns: [
        baseTurn({ id: 't-1', assistantId: 'a-1', trigger: 'user', settled: false }),
        baseTurn({ id: 't-2', assistantId: 'a-2', trigger: 'subagent', settled: false }),
        baseTurn({ id: 't-3', assistantId: 'a-3', trigger: 'subagent', settled: true }),
      ],
      messages: [
        { id: 'u-1', turnId: 't-1', role: 'user', text: 'Ship coupon row' },
        {
          id: 'a-1',
          turnId: 't-1',
          role: 'assistant',
          audience: 'agent',
          text: 'Spawned 2 workers',
        },
        { id: 'a-2', turnId: 't-2', role: 'assistant', audience: 'agent', text: 'Worker 1 done' },
        { id: 'a-3', turnId: 't-3', role: 'assistant', audience: 'user', text: 'Done!' },
      ],
    }
    const projection = projectUserThread(task)
    expect(projection.hiddenAnchors.get('u-1')).toMatchObject({
      hiddenStepCount: 2,
      turnIds: ['t-1', 't-2'],
    })
  })

  it('extracts and strips [[HANDOFF_TO_AGENT: ...]] directives cleanly during and after streaming', () => {
    expect(
      parseMidTurnHandoff(
        'Got it — I will include the expiry date.\n[[HANDOFF_TO_AGENT: Show expiry date on EXPIRED coupons]]',
      ),
    ).toEqual({
      visibleText: 'Got it — I will include the expiry date.',
      directive: 'Show expiry date on EXPIRED coupons',
    })
    expect(
      parseMidTurnHandoff('Got it — passing that along.\n[[HANDOFF_TO_AGENT: Show exp'),
    ).toEqual({
      visibleText: 'Got it — passing that along.',
    })
    expect(parseMidTurnHandoff('No — mobile promo codes stay untouched.')).toEqual({
      visibleText: 'No — mobile promo codes stay untouched.',
    })
  })

  it('queues normally and allows direct interrupts on plain turns, forking only when subagents or pipeline/PR watches are active', () => {
    const plainRunningTask = {
      id: 'task-1',
      status: 'running' as const,
      runPhase: 'provider' as const,
    }
    expect(taskHasBackgroundCoordinators(plainRunningTask)).toBe(false)
    // Plain running thread: queue NEVER forks, steer interrupts directly (NEVER forks)
    expect(
      shouldUseMidTurnFork({
        userAgentThreadsSupported: true,
        task: plainRunningTask,
        endpoint: '/api/tasks/message',
        mode: 'queue',
        attachmentCount: 0,
        text: 'Queue this next',
      }),
    ).toBe(false)
    expect(
      shouldUseMidTurnFork({
        userAgentThreadsSupported: true,
        task: plainRunningTask,
        endpoint: '/api/tasks/steer',
        mode: 'steer',
        attachmentCount: 0,
        text: 'Stop and change approach',
      }),
    ).toBe(false)

    // Active subagent: queue STILL queues normally; steer forks instead of tearing down subagents
    const withSubagent = {
      ...plainRunningTask,
      subagents: [
        {
          id: 's1',
          provider: 'claude',
          name: 'Worker',
          source: 'dovo' as const,
          status: 'working' as const,
          startedAt: '2026-12-20T10:00:00.000Z',
          updatedAt: '2026-12-20T10:00:05.000Z',
        },
      ],
    }
    expect(taskHasBackgroundCoordinators(withSubagent)).toBe(true)
    const withNativeSubagent = {
      ...plainRunningTask,
      subagents: [
        {
          id: 's2',
          provider: 'claude',
          name: 'Native worker',
          sessionLive: true,
          status: 'working' as const,
          startedAt: '2026-12-20T10:00:00.000Z',
          updatedAt: '2026-12-20T10:00:05.000Z',
        },
      ],
    }
    expect(taskHasBackgroundCoordinators(withNativeSubagent)).toBe(true)
    expect(
      shouldUseMidTurnFork({
        userAgentThreadsSupported: true,
        task: withSubagent,
        endpoint: '/api/tasks/message',
        mode: 'queue',
        attachmentCount: 0,
        text: 'Run after this turn',
      }),
    ).toBe(false)
    expect(
      shouldUseMidTurnFork({
        userAgentThreadsSupported: true,
        task: withSubagent,
        endpoint: '/api/tasks/steer',
        mode: 'steer',
        attachmentCount: 0,
        text: 'How are the workers doing?',
      }),
    ).toBe(true)

    // Active pipeline watch or PR watch: steer forks, queue stays queue
    const withPipelineWatch = {
      ...plainRunningTask,
      watchCounts: { pipelines: 1, pullRequests: 0, failures: 0 },
    }
    const withPrWatch = {
      ...plainRunningTask,
      watchCounts: { pipelines: 0, pullRequests: 1, failures: 0 },
    }
    expect(taskHasBackgroundCoordinators(withPipelineWatch)).toBe(true)
    expect(taskHasBackgroundCoordinators(withPrWatch)).toBe(true)
    expect(
      shouldUseMidTurnFork({
        userAgentThreadsSupported: true,
        task: withPipelineWatch,
        endpoint: '/api/tasks/steer',
        mode: 'steer',
        attachmentCount: 0,
        text: 'What failed in CI?',
      }),
    ).toBe(true)
    expect(
      shouldUseMidTurnFork({
        userAgentThreadsSupported: true,
        task: withPrWatch,
        endpoint: '/api/tasks/steer',
        mode: 'steer',
        attachmentCount: 0,
        text: 'Address the latest PR comment',
      }),
    ).toBe(true)

    // Delegated running child task triggers fork on steer, but completed child does not
    expect(
      taskHasBackgroundCoordinators(plainRunningTask, [
        {
          id: 'child-1',
          status: 'running',
          delegation: {
            parentTaskId: 'task-1',
            parentRunId: 'run-1',
            key: 'k1',
            completion: 'pending',
          },
        },
      ]),
    ).toBe(true)
    expect(
      taskHasBackgroundCoordinators(plainRunningTask, [
        {
          id: 'child-1',
          status: 'review',
          delegation: {
            parentTaskId: 'task-1',
            parentRunId: 'run-1',
            key: 'k1',
            completion: 'read',
          },
        },
      ]),
    ).toBe(false)
  })
})

describe('deriveAgentSubthreadBarState and formatWorkerStatusLabel', () => {
  it('formats raw worker statuses into human-readable labels', () => {
    expect(formatWorkerStatusLabel('running')).toBe('Working')
    expect(formatWorkerStatusLabel('working')).toBe('Working')
    expect(formatWorkerStatusLabel('review')).toBe('Ready')
    expect(formatWorkerStatusLabel('failed')).toBe('Failed')
    expect(formatWorkerStatusLabel('cancelled')).toBe('Stopped')
    expect(formatWorkerStatusLabel('queued')).toBe('Queued')
  })

  it('derives routing, working, blocked, ready, and standby bar states cleanly', () => {
    const main = { id: 'main-1', status: 'review' as const, agentThreadId: 'agent-1' }

    const routing = deriveAgentSubthreadBarState({
      routingEnabled: true,
      mainTask: main,
      agentSubthread: {
        id: 'agent-1',
        title: 'Agent · Main',
        status: 'running',
        runPhase: 'preparing',
        activity: 'Preparing checkout',
        files: [],
      },
      activeSubagents: 0,
      fileCount: 0,
    })
    expect(routing.visible).toBe(true)
    expect(routing.phase).toBe('routing')
    expect(routing.headline).toBe('Starting work…')
    expect(routing.detail).toBe('Preparing checkout')

    const working = deriveAgentSubthreadBarState({
      routingEnabled: true,
      mainTask: main,
      agentSubthread: {
        id: 'agent-1',
        title: 'Agent · Main',
        status: 'running',
        runPhase: 'provider',
        activity: 'Editing routes.ts',
        files: [],
      },
      activeSubagents: 2,
      fileCount: 1,
    })
    expect(working.phase).toBe('working')
    expect(working.headline).toBe('Working')
    expect(working.detail).toBe('Editing routes.ts · 2 helpers')

    const blocked = deriveAgentSubthreadBarState({
      routingEnabled: true,
      mainTask: main,
      agentSubthread: {
        id: 'agent-1',
        title: 'Agent · Main',
        status: 'running',
        files: [],
      },
      activeSubagents: 1,
      fileCount: 0,
      needsApproval: true,
    })
    expect(blocked.phase).toBe('needs-approval')
    expect(blocked.headline).toBe('Approval needed')

    const standby = deriveAgentSubthreadBarState({
      routingEnabled: true,
      mainTask: { id: 'main-2', status: 'draft' },
      activeSubagents: 0,
      fileCount: 0,
    })
    expect(standby.visible).toBe(false)
    expect(standby.phase).toBe('standby')
    expect(standby.headline).toBe('')

    // Ineligible threads (replica, example, code-review, archived) must NOT advertise standby routing.
    for (const ineligible of [
      {
        id: 'r1',
        status: 'draft' as const,
        replica: {
          ownerRuntimeId: 'rt-1',
          threadId: 't-1',
          ownerName: 'Studio',
          projectName: 'Dovo',
        },
      },
      { id: 'e1', status: 'draft' as const, example: true },
      { id: 'cr1', status: 'draft' as const, origin: 'code-review' as const },
      { id: 'a1', status: 'draft' as const, archivedAt: '2026-12-20T00:00:00Z' },
    ]) {
      const state = deriveAgentSubthreadBarState({
        routingEnabled: true,
        mainTask: ineligible,
        activeSubagents: 0,
        fileCount: 0,
      })
      expect(state.visible).toBe(false)
    }
  })

  it('correlates linked agent runs and deduplicates prompts and settled final replies', () => {
    const runs = projectLinkedAgentRuns(
      {
        messages: [
          {
            id: 'u1',
            role: 'user',
            text: 'Fix focus bug',
            routedAgentMessageId: 'routed:u1',
            createdAt: '2026-12-22T10:00:00Z',
          },
          {
            id: 'agent-reply:t1',
            role: 'assistant',
            text: 'Fixed the focus bug.',
            turnId: 't1',
            routedAgentMessageId: 'a1-final',
            createdAt: '2026-12-22T10:01:00Z',
          },
        ],
        turns: [],
      },
      {
        id: 'agent-1',
        status: 'review',
        turns: [
          {
            id: 't1',
            assistantId: 'a1-final',
            agentId: 'codex',
            provider: 'codex',
            model: 'gpt-6.3-astra',
            startedAt: '2026-12-22T10:00:00Z',
            finishedAt: '2026-12-22T10:01:00Z',
            status: 'completed',
          },
        ],
        messages: [
          { id: 'routed:u1', turnId: 't1', role: 'user', text: 'Fix focus bug' },
          { id: 'a1-mid', turnId: 't1', role: 'assistant', text: 'Checking focus-guard.ts…' },
          { id: 'a1-final', turnId: 't1', role: 'assistant', text: 'Fixed the focus bug.' },
        ],
      },
    )
    expect(runs).toHaveLength(1)
    expect(runs[0]?.mainUserMessageId).toBe('u1')
    expect(runs[0]?.mainAssistantMessageId).toBe('agent-reply:t1')
    expect(runs[0]?.engineMessages.map((m) => m.id)).toEqual(['a1-mid'])
  })

  it('correlates routed user messages without turnId and preserves older settled runs from mainTask.turns', () => {
    const runs = projectLinkedAgentRuns(
      {
        messages: [
          {
            id: 'u1',
            role: 'user',
            text: 'First task',
            routedAgentMessageId: 'routed:u1',
            createdAt: '2026-12-22T10:00:00Z',
          },
          {
            id: 'agent-reply:t1',
            role: 'assistant',
            text: 'First done.',
            turnId: 't1',
            routedAgentThreadId: 'agent-1',
            routedAgentMessageId: 'a1',
            createdAt: '2026-12-22T10:01:00Z',
          },
          {
            id: 'u2',
            role: 'user',
            text: 'Second task',
            routedAgentMessageId: 'routed:u2',
            createdAt: '2026-12-22T10:05:00Z',
          },
          {
            id: 'agent-reply:t2',
            role: 'assistant',
            text: 'Second done.',
            turnId: 't2',
            routedAgentThreadId: 'agent-1',
            routedAgentMessageId: 'a2-final',
            createdAt: '2026-12-22T10:06:00Z',
          },
        ],
        turns: [
          {
            id: 't1',
            assistantId: 'agent-reply:t1',
            agentId: 'codex',
            provider: 'codex',
            model: 'gpt-6.3-astra',
            startedAt: '2026-12-22T10:00:00Z',
            finishedAt: '2026-12-22T10:01:00Z',
            status: 'completed',
          },
        ],
      },
      {
        id: 'agent-1',
        status: 'review',
        // Simulate an unhydrated/summary child carrying only its latest turn and messages without turnId.
        turns: [
          {
            id: 't2',
            assistantId: 'a2-final',
            agentId: 'codex',
            provider: 'codex',
            model: 'gpt-6.3-astra',
            startedAt: '2026-12-22T10:05:00Z',
            finishedAt: '2026-12-22T10:06:00Z',
            status: 'completed',
          },
        ],
        messages: [
          { id: 'routed:u2', role: 'user', text: 'Second task' },
          { id: 'a2-step', role: 'assistant', text: 'Inspecting files…' },
          { id: 'a2-final', role: 'assistant', text: 'Second done.' },
        ],
      },
    )
    expect(runs).toHaveLength(2)
    expect(runs[0]?.id).toBe('t1')
    expect(runs[0]?.index).toBe(1)
    expect(runs[0]?.total).toBe(2)
    expect(runs[0]?.mainAssistantMessageId).toBe('agent-reply:t1')
    expect(runs[1]?.id).toBe('t2')
    expect(runs[1]?.index).toBe(2)
    expect(runs[1]?.mainUserMessageId).toBe('u2')
    expect(runs[1]?.mainAssistantMessageId).toBe('agent-reply:t2')
    expect(runs[1]?.engineMessages.map((m) => m.id)).toEqual(['a2-step'])
  })
})
