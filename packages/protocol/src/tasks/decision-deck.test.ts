import { describe, expect, it } from 'vite-plus/test'
import { buildProofOfDoneReceipt, formatProofSummary } from './proof-receipt.js'
import {
  buildPlanImplementationPrompt,
  IMPLEMENT_PLAN_PROMPT,
  parsePlanSteps,
} from '../conversation/workflow/plan-mode.js'
import {
  buildAttentionInbox,
  groupIdenticalApprovals,
  isBlockingAttentionKind,
} from './attention-inbox.js'
import type { RuntimeOverview } from '../runtime/connection/runtime-fleet.js'
import type { Task } from '../workspace.js'

const baseTask: Task = {
  id: 't1',
  title: 'Fix reconnect loop',
  repositoryId: 'repo-1',
  agentId: 'codex',
  status: 'review',
  createdAt: '2026-12-06T10:00:00Z',
  draft: '',
  files: [],
  example: false,
  messages: [],
}

describe('revision-bound Proof of Done', () => {
  it('marks matching revision checks as passed and older revision checks as stale', () => {
    const turn = {
      id: 'turn-1',
      status: 'completed' as const,
      checkpoint: { before: 'aaa1111', after: 'bbb2222', files: [], omitted: [] },
    }
    const passed = buildProofOfDoneReceipt(
      baseTask,
      turn,
      [],
      [
        {
          revision: 'bbb2222',
          command: 'pnpm test',
          status: 'passed',
          exitCode: 0,
          verifiedAt: '2026-12-06T10:01:00Z',
        },
      ],
    )
    expect(passed.verificationState).toBe('passed')
    expect(passed.status).toBe('verified')
    expect(formatProofSummary(passed)).toBe('✓ 1 check · bbb2222')

    const stale = buildProofOfDoneReceipt(
      baseTask,
      turn,
      [],
      [
        {
          revision: 'aaa1111',
          command: 'pnpm test',
          status: 'passed',
          exitCode: 0,
          verifiedAt: '2026-12-06T09:59:00Z',
        },
      ],
    )
    expect(stale.verificationState).toBe('stale')
    expect(stale.status).toBe('unverified')
    expect(formatProofSummary(stale)).toBe('Stale proof · bbb2222')
  })
})

describe('editable plan steps', () => {
  it('parses numbered steps and emits compact skip/note adjustments', () => {
    const steps = parsePlanSteps(
      '1. Update schema\n2. Wire runtime endpoint\n3) Add regression test\n',
    )
    expect(steps).toEqual([
      { index: 1, text: 'Update schema' },
      { index: 2, text: 'Wire runtime endpoint' },
      { index: 3, text: 'Add regression test' },
    ])
    expect(buildPlanImplementationPrompt(steps, {})).toBe(IMPLEMENT_PLAN_PROMPT)
    const edited = buildPlanImplementationPrompt(steps, {
      2: { skip: true },
      3: { note: 'reuse existing helper' },
    })
    expect(edited).toContain('Skip step 2.')
    expect(edited).toContain('Step 3: reuse existing helper')
  })
})

describe('attention inbox plans, inline questions, proofs, and grouped approvals', () => {
  it('promotes plans as blocking, carries proof summaries, and keeps different worktree paths separate', () => {
    const planTask: Task = {
      ...baseTask,
      id: 't-plan',
      title: 'Refactor auth',
      messages: [
        { id: 'u1', role: 'user', text: 'Plan auth refactor', plan: true },
        { id: 'a1', role: 'assistant', text: '1. Split tokens\n2. Update tests' },
      ],
    }
    const reviewTask: Task = {
      ...baseTask,
      id: 't-review',
      title: 'Add metrics',
      proofSummary: {
        status: 'passed',
        checksPassed: 3,
        checksFailed: 0,
        visualCaptures: 1,
        revision: 'abc1234',
        label: '✓ 3 checks · 1 capture · abc1234',
      },
      turns: [
        {
          id: 'tr1',
          assistantId: 'm1',
          agentId: 'codex',
          provider: 'codex',
          model: '',
          status: 'completed',
          startedAt: '2026-12-06T10:00:00Z',
          finishedAt: '2026-12-06T10:01:00Z',
        },
      ],
    }
    const raceA: Task = { ...baseTask, id: 'race-a', status: 'running', title: 'Race A' }
    const raceB: Task = { ...baseTask, id: 'race-b', status: 'running', title: 'Race B' }

    const overview = {
      profile: {
        id: 'mac-1',
        name: 'Mac Studio',
        connection: { address: 'http://mac.local:3000', token: 'token-mac-012345678901' },
      },
      connected: true,
      lastSeen: '2026-12-06T10:02:00Z',
      error: null,
      pulls: null,
      pullError: null,
      snapshot: {
        workspace: {
          version: 1,
          tasks: [planTask, reviewTask, raceA, raceB],
          agents: [],
          repositories: [],
          automations: [],
          runtimeAddress: '',
        },
        approvals: [
          {
            id: 'ap-1',
            taskId: 'race-a',
            title: 'Run pnpm test',
            detail: 'cwd=/tmp/worktrees/race-a/app pnpm test',
            createdAt: '2026-12-06T10:02:00Z',
          },
          {
            id: 'ap-2',
            taskId: 'race-b',
            title: 'Run pnpm test',
            detail: 'cwd=/tmp/worktrees/race-b/app pnpm test',
            createdAt: '2026-12-06T10:02:01Z',
          },
        ],
        questions: [],
      },
    } as unknown as RuntimeOverview

    const items = buildAttentionInbox([overview])
    expect(items.some((item) => item.kind === 'plan' && item.taskId === 't-plan')).toBe(true)
    expect(isBlockingAttentionKind('plan')).toBe(true)
    const reviewItem = items.find((item) => item.kind === 'review' && item.taskId === 't-review')
    expect(reviewItem?.summary).toBe('✓ 3 checks · 1 capture · abc1234')

    const grouped = groupIdenticalApprovals(items)
    const approvals = grouped.filter((item) => item.kind === 'approval')
    expect(approvals).toHaveLength(2)
    const first = approvals[0]!
    const variants = ['test Cart.ts', 'test cart.ts', 'test "a  b"', 'test "a b"'].map(
      (detail) => ({ ...first, detail }),
    )
    expect(groupIdenticalApprovals(variants)).toHaveLength(4)
    expect(
      groupIdenticalApprovals([
        first,
        { ...first, scopes: { session: true, always: false } },
        { ...first, scopes: { session: false, always: true } },
      ]),
    ).toHaveLength(3)
    expect(
      groupIdenticalApprovals([first, { ...first, requestId: 'another' }])[0]?.groupedMembers,
    ).toHaveLength(2)
    const failed = { ...reviewTask, status: 'failed' as const }
    const project = (task: Task) =>
      buildAttentionInbox([
        {
          ...overview,
          snapshot: {
            ...overview.snapshot!,
            workspace: { ...overview.snapshot!.workspace, tasks: [task] },
          },
        },
      ])
    expect(project(failed)[0]?.summary).toContain('Run failed')
    expect(project({ ...failed, archived: true })).toHaveLength(0)
  })
})
