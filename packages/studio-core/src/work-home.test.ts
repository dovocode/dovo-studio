import { describe, expect, it } from 'vite-plus/test'
import { defaultTaskHarness, type Repository, type Task } from '@dovo/protocol'
import { createTask } from './workspace/actions'
import {
  buildWorkHomeSnapshot,
  buildWorkHomeStarters,
  isTaskReadyToReview,
  matchesSidebarFocusFilter,
  type WorkHomeSource,
} from './work-home'

const NOW = Date.parse('2026-12-29T18:00:00.000Z')

const codeRepo: Repository = {
  id: 'repo-app',
  name: 'dovo-studio',
  path: '/dev/dovo-studio',
  branch: 'main',
}

const scratchRepo: Repository = {
  id: 'scratch',
  kind: 'scratch',
  name: 'No Project',
  path: '/scratch',
  branch: '',
}

const notesFolder: Repository = {
  id: 'folder-notes',
  kind: 'folder',
  name: 'Product notes',
  path: '/notes',
  branch: '',
}

function makeTask(overrides: Partial<Task> & { id: string; title: string }): Task {
  return {
    ...createTask({
      title: overrides.title,
      objective: '',
      agentId: '',
      repositoryId: overrides.repositoryId ?? codeRepo.id,
      harness: { ...defaultTaskHarness('codex'), model: 'gpt-6.3-astra' },
    }),
    ...overrides,
  }
}

describe('work-home functional core', () => {
  it('stays calm with zero activity when only draft or historical viewed tasks exist', () => {
    const oldViewed = makeTask({
      id: 't-old',
      title: 'Old completed thread',
      status: 'done',
      updatedAt: '2026-12-28T10:00:00.000Z',
    })
    const draft = makeTask({
      id: 't-draft',
      title: 'New thread',
      status: 'draft',
    })

    const snap = buildWorkHomeSnapshot(
      [
        {
          runtimeId: 'mac',
          runtimeName: 'MacBook',
          online: true,
          tasks: [oldViewed, draft],
          repositories: [scratchRepo, codeRepo],
          agents: [],
        },
      ],
      { now: NOW },
    )

    expect(snap.pulse.hasActivity).toBe(false)
    expect(snap.pulse.mode).toBe('calm')
    expect(snap.needsYou).toHaveLength(0)
    expect(snap.inFlight).toHaveLength(0)
    expect(snap.readyToReview).toHaveLength(0)
  })

  it('ranks approvals, questions, CI failures, running multi-agent swarms, and ready reviews accurately', () => {
    const parentRunning = makeTask({
      id: 't-parent',
      title: 'Overhaul desktop home',
      status: 'running',
      activity: 'Editing work-home.ts',
      checkoutBranch: 'feat/work-home',
      updatedAt: '2026-12-29T17:59:00.000Z',
    })
    const subagentRunning = makeTask({
      id: 't-sub-1',
      title: 'Code reviewer',
      status: 'running',
      delegation: {
        parentTaskId: 't-parent',
        parentRunId: 'run-parent-1',
        role: 'subagent',
        key: 'sub-1',
      },
      updatedAt: '2026-12-29T17:58:00.000Z',
    })
    const ciFailTask = makeTask({
      id: 't-ci',
      title: 'Fix auth retry',
      status: 'review',
      pullStatus: {
        url: 'https://github.com/dovo/studio/pull/42',
        number: 42,
        title: 'Fix auth retry',
        state: 'open',
        checks: 'failed',
        failedChecks: ['typecheck'],
        checkedAt: '2026-12-29T17:39:00.000Z',
      },
      updatedAt: '2026-12-29T17:40:00.000Z',
    })
    const readyTask = makeTask({
      id: 't-ready',
      title: 'Polish mobile cards',
      status: 'done',
      files: [
        {
          path: 'apps/mobile/src/screens/tasks.tsx',
          before: 'const a = 1\nconst b = 2\n',
          after: 'const a = 1\nconst b = 20\nconst c = 3\nconst d = 4\n',
          viewed: false,
        },
      ],
      turns: [
        {
          id: 'turn-1',
          assistantId: 'a-1',
          agentId: '',
          provider: 'claude',
          model: 'claude-opus-4-7',
          status: 'completed',
          startedAt: '2026-12-29T17:30:00.000Z',
          finishedAt: '2026-12-29T17:35:00.000Z',
        },
      ],
      updatedAt: '2026-12-29T17:35:00.000Z',
    })
    const questionTask = makeTask({
      id: 't-question',
      title: 'Draft launch announcement',
      repositoryId: scratchRepo.id,
      status: 'running',
      updatedAt: '2026-12-29T17:57:00.000Z',
    })

    const source: WorkHomeSource = {
      runtimeId: 'cod',
      runtimeName: 'cod',
      online: true,
      tasks: [parentRunning, subagentRunning, ciFailTask, readyTask, questionTask],
      repositories: [scratchRepo, codeRepo],
      agents: [],
      approvals: [
        {
          id: 'apr-1',
          taskId: 't-sub-1',
          title: 'Run shell command',
          detail: JSON.stringify({ command: 'pnpm test' }),
          createdAt: '2026-12-29T17:59:30.000Z',
        },
      ],
      questions: [
        {
          id: 'q-1',
          taskId: 't-question',
          createdAt: '2026-12-29T17:58:30.000Z',
          prompt: {
            title: 'Audience',
            questions: [
              {
                id: 'audience',
                header: 'Audience',
                question: 'Who is the primary reader?',
                inputType: 'text',
                multiple: false,
                custom: false,
                secret: false,
                required: true,
                options: [
                  {
                    label: 'Developers',
                    value: 'developers',
                    description: 'Engineers and builders',
                  },
                  { label: 'Everyone', value: 'everyone', description: 'All teammates' },
                ],
              },
            ],
          },
        },
      ],
      activeBarriers: [
        {
          id: 'bar-1',
          status: 'waiting',
          mode: 'all',
          createdAt: '2026-12-29T17:50:00.000Z',
          updatedAt: '2026-12-29T17:55:00.000Z',
          targets: [
            {
              taskId: 't-parent',
              title: 'Overhaul desktop home',
              desiredStates: ['done'],
              satisfied: false,
            },
            {
              taskId: 't-ready',
              title: 'Polish mobile cards',
              desiredStates: ['done'],
              satisfied: true,
            },
          ],
          action: {
            kind: 'new-thread',
            title: 'Run release verification',
            prompt: 'Verify release',
          },
        },
      ],
    }

    const snap = buildWorkHomeSnapshot([source], { now: NOW })

    expect(snap.pulse.mode).toBe('multi-agent')
    expect(snap.pulse.needsYouCount).toBe(3)
    expect(snap.pulse.workingThreadsCount).toBe(2)
    expect(snap.pulse.workingAgentCount).toBe(3) // parent + subagent + questionTask
    expect(snap.pulse.readyCount).toBe(1)
    expect(snap.pulse.activeBarriersCount).toBe(1)

    // Priority order: approval (10) -> question (15) -> ci-failure (25)
    expect(snap.needsYou.map((item) => item.kind)).toEqual(['approval', 'question', 'ci-failure'])
    // Subagent approval maps cleanly to parent thread while keeping childLabel visible
    expect(snap.needsYou[0]?.taskId).toBe('t-parent')
    expect(snap.needsYou[0]?.childLabel).toBe('Code reviewer')
    expect(snap.needsYou[0]?.detail).toBe('pnpm test')

    // Question extracts inline choices and marks non-code scratch project
    expect(snap.needsYou[1]?.isCodeProject).toBe(false)
    expect(snap.needsYou[1]?.projectName).toBe('General')
    expect(snap.needsYou[1]?.question?.mode).toBe('choice')
    expect(snap.needsYou[1]?.question?.choices).toHaveLength(2)

    // Parent thread aggregates its running subagent count and is ranked first inFlight
    expect(snap.inFlight[0]?.taskId).toBe('t-parent')
    expect(snap.inFlight[0]?.activeSubagentCount).toBe(1)
    expect(snap.inFlight[0]?.isMultiAgent).toBe(true)

    // Ready to review computes diff totals and omits CI-failed thread already in needsYou
    expect(snap.readyToReview).toHaveLength(1)
    expect(snap.readyToReview[0]?.taskId).toBe('t-ready')
    expect(snap.readyToReview[0]?.additions).toBe(3)
    expect(snap.readyToReview[0]?.deletions).toBe(1)
    expect(snap.readyToReview[0]?.hasDiff).toBe(true)

    // Waiting barrier summarized cleanly
    expect(snap.barriers[0]?.doneCount).toBe(1)
    expect(snap.barriers[0]?.totalCount).toBe(2)
  })

  it('adapts starter prompts between developer code repositories and general non-code workspaces', () => {
    const devStarters = buildWorkHomeStarters({
      hasGitRepositories: true,
      selectedRepositoryKind: undefined,
    })
    expect(devStarters.map((s) => s.title)).toEqual([
      'Map codebase',
      'Review changes',
      'Performance wins',
    ])

    const nonDevStarters = buildWorkHomeStarters({
      hasGitRepositories: false,
      selectedRepositoryKind: 'scratch',
    })
    expect(nonDevStarters.map((s) => s.title)).toEqual([
      'Research a topic',
      'Draft or edit',
      'Plan a project',
    ])

    const folderStarters = buildWorkHomeStarters({
      hasGitRepositories: true,
      selectedRepositoryKind: notesFolder.kind,
    })
    expect(folderStarters.map((s) => s.title)).toEqual([
      'Research a topic',
      'Draft or edit',
      'Plan a project',
    ])
  })

  it('filters sidebar threads consistently across needs-you, working, and ready states', () => {
    const running = makeTask({ id: 'r1', title: 'Running', status: 'running' })
    const blocked = makeTask({ id: 'b1', title: 'Blocked', status: 'running' })
    const ready = makeTask({
      id: 'd1',
      title: 'Done',
      status: 'done',
      turns: [
        {
          id: 't1',
          assistantId: 'a1',
          agentId: '',
          provider: 'codex',
          model: 'gpt-6.3-astra',
          status: 'completed',
          startedAt: '2026-12-29T17:00:00.000Z',
          finishedAt: '2026-12-29T17:05:00.000Z',
        },
      ],
    })

    expect(matchesSidebarFocusFilter(blocked, 'needs-you', { needsInput: true, now: NOW })).toBe(
      true,
    )
    expect(matchesSidebarFocusFilter(running, 'needs-you', { needsInput: false, now: NOW })).toBe(
      false,
    )
    expect(matchesSidebarFocusFilter(running, 'working', { needsInput: false, now: NOW })).toBe(
      true,
    )
    expect(matchesSidebarFocusFilter(ready, 'ready', { needsInput: false, now: NOW })).toBe(true)
    expect(isTaskReadyToReview(ready, { now: NOW, hasAttention: true })).toBe(false)
  })

  it('orders plan, failed run, secure input, waiting feedback, and offline computer states safely', () => {
    const planTask = makeTask({
      id: 't-plan',
      title: 'Refactor auth flow',
      status: 'review',
      planAwaitingApproval: true,
      updatedAt: '2026-12-29T17:50:00.000Z',
    })
    const failedTask = makeTask({
      id: 't-fail',
      title: 'Run migration',
      status: 'failed',
      activity: 'Process exited with code 1',
      updatedAt: '2026-12-29T17:45:00.000Z',
    })
    const waitingTask = makeTask({
      id: 't-wait',
      title: 'Write release notes',
      repositoryId: notesFolder.id,
      status: 'review',
      waitingForFeedback: true,
      updatedAt: '2026-12-29T17:40:00.000Z',
    })
    const snoozedTask = makeTask({
      id: 't-snooze',
      title: 'Snoozed thread',
      status: 'review',
      waitingForFeedback: true,
      snoozedUntil: '2026-12-30T09:00:00.000Z',
      updatedAt: '2026-12-29T17:39:00.000Z',
    })
    const offlineReady = makeTask({
      id: 't-offline-ready',
      title: 'Finished on laptop',
      status: 'done',
      turns: [
        {
          id: 'turn-off',
          assistantId: 'a-off',
          agentId: '',
          provider: 'codex',
          model: 'gpt-6.3-astra',
          status: 'completed',
          startedAt: '2026-12-29T17:00:00.000Z',
          finishedAt: '2026-12-29T17:10:00.000Z',
        },
      ],
      updatedAt: '2026-12-29T17:10:00.000Z',
    })

    const snap = buildWorkHomeSnapshot(
      [
        {
          runtimeId: 'cod',
          runtimeName: 'cod',
          online: true,
          tasks: [planTask, failedTask, waitingTask, snoozedTask],
          repositories: [codeRepo, notesFolder],
          agents: [],
          secureInputs: [{ id: 'sec-1', taskId: 't-wait', title: 'API key needed' }],
        },
        {
          runtimeId: 'mac',
          runtimeName: 'MacBook',
          online: false,
          tasks: [offlineReady],
          repositories: [codeRepo],
          agents: [],
        },
      ],
      { now: NOW },
    )

    // waitingTask already has a higher-priority secure-input so it is not duplicated as waiting-feedback
    expect(snap.needsYou.map((item) => item.kind)).toEqual(['secure-input', 'plan', 'run-failed'])
    expect(snap.pulse.onlineComputers).toBe(1)
    expect(snap.pulse.totalComputers).toBe(2)
    expect(snap.readyToReview).toHaveLength(1)
    expect(snap.readyToReview[0]?.offline).toBe(true)
    expect(snap.readyToReview[0]?.canSettle).toBe(false)
    expect(matchesSidebarFocusFilter(planTask, 'needs-you', { needsInput: false, now: NOW })).toBe(
      true,
    )
    expect(
      matchesSidebarFocusFilter(failedTask, 'needs-you', { needsInput: false, now: NOW }),
    ).toBe(true)
  })
})
