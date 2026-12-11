import { describe, expect, it } from 'vite-plus/test'
import type { TaskMetadata } from '@dovo/protocol'
import {
  buildWorkspaceInboxModel,
  matchesInboxItemFilter,
  type InboxRuntimeInput,
} from './inbox-model'

function makeTask(overrides: Partial<TaskMetadata> = {}): TaskMetadata {
  return {
    id: 'task-1',
    repositoryId: 'repo-1',
    title: 'Sample thread',
    checkoutBranch: 'feat/sample',
    status: 'done',
    draft: '',
    files: [{ path: 'src/app.ts', before: '', after: '', viewed: false }],
    createdAt: '2026-12-10T10:00:00.000Z',
    updatedAt: '2026-12-10T10:10:00.000Z',
    ...overrides,
  } as TaskMetadata
}

describe('buildWorkspaceInboxModel', () => {
  it('surfaces plans, failing CI, ready PRs, failed threads, questions with options, running work, snoozed items, and enriches metadata', () => {
    const now = Date.parse('2026-12-11T01:00:00.000Z')
    const runtime: InboxRuntimeInput = {
      repositories: [
        { id: 'repo-1', name: 'dovo-studio' },
        { id: 'repo-2', name: 'dovo-runtime' },
      ],
      rawQuestions: [
        {
          id: 'q-1',
          taskId: 't-question',
          createdAt: '2026-12-11T00:55:00.000Z',
          prompt: {
            title: 'Choose migration strategy',
            questions: [
              {
                id: 'strategy',
                header: 'Migration',
                question: 'Use expand-contract migration?',
                inputType: 'text',
                custom: false,
                multiple: false,
                secret: false,
                required: true,
                options: [
                  {
                    label: 'Expand-contract (Recommended)',
                    value: 'expand-contract',
                    description: 'Zero downtime',
                  },
                  { label: 'Direct cutover', value: 'direct', description: 'Single migration' },
                ],
              },
            ],
          },
        },
      ],
      source: {
        runtimeId: 'mac',
        runtimeName: 'MacBook Pro',
        offline: false,
        automations: [
          {
            id: 'auto-1',
            name: 'Nightly server check',
            enabled: true,
            nodes: [],
            edges: [],
          } as never,
        ],
        runs: [
          {
            id: 'run-1',
            automationId: 'auto-1',
            status: 'running',
            createdAt: '2026-12-11T00:58:00.000Z',
            updatedAt: '2026-12-11T00:58:00.000Z',
          } as never,
        ],
        pendingApprovals: [
          {
            id: 'appr-1',
            taskId: 't-running',
            title: 'Run pnpm db:migrate',
            subtitle: 'pnpm --filter @dovo/runtime db:migrate',
            createdAt: '2026-12-11T00:59:00.000Z',
          },
        ],
        pendingQuestions: [
          {
            id: 'q-1',
            taskId: 't-question',
            title: 'Choose migration strategy',
            subtitle: 'Use expand-contract migration?',
            createdAt: '2026-12-11T00:55:00.000Z',
          },
        ],
        tasks: [
          makeTask({
            id: 't-running',
            title: 'Upgrade Postgres schema',
            status: 'running',
            activeRunId: 'active-1',
            activity: 'Running integration checks…',
            updatedAt: '2026-12-11T00:59:00.000Z',
          }),
          makeTask({
            id: 't-question',
            title: 'Plan auth token rotation',
            status: 'review',
            updatedAt: '2026-12-11T00:55:00.000Z',
          }),
          makeTask({
            id: 't-ci',
            title: 'Fix Jira ADF parser',
            status: 'review',
            pullStatus: {
              state: 'open',
              number: 418,
              url: 'https://github.com/dovo/studio/pull/418',
              checks: 'failed',
              failedChecks: ['typecheck', 'jira-unit'],
              checkedAt: '2026-12-11T00:50:00.000Z',
            },
            updatedAt: '2026-12-11T00:50:00.000Z',
          }),
          makeTask({
            id: 't-ready',
            repositoryId: 'repo-2',
            title: 'Add bot auto-wake for MCP tools',
            status: 'done',
            pullStatus: {
              state: 'open',
              number: 422,
              url: 'https://github.com/dovo/studio/pull/422',
              checks: 'passed',
              draft: false,
              checkedAt: '2026-12-11T00:40:00.000Z',
            },
            updatedAt: '2026-12-11T00:40:00.000Z',
          }),
          makeTask({
            id: 't-failed',
            title: 'Sync remote docker logs',
            status: 'failed',
            activity: 'SSH connection timed out',
            updatedAt: '2026-12-11T00:30:00.000Z',
          }),
          makeTask({
            id: 't-snoozed',
            title: 'Clean up old feature flags',
            status: 'review',
            snoozedUntil: '2026-12-11T03:00:00.000Z',
            updatedAt: '2026-12-11T00:20:00.000Z',
          }),
          makeTask({
            id: 't-done',
            title: 'Polish markdown tables',
            status: 'done',
            proofSummary: {
              status: 'passed',
              label: 'Verified: 14 tests passed',
              checksPassed: 14,
              checksFailed: 0,
              visualCaptures: 2,
            },
            updatedAt: '2026-12-11T00:10:00.000Z',
          }),
        ],
      },
    }

    const model = buildWorkspaceInboxModel({
      runtimes: [runtime],
      readKeys: [],
      dismissedKeys: [],
      now,
    })

    // Priority ordering & rich signals present
    const kinds = model.items.map((item) => item.kind)
    expect(kinds).toContain('approval')
    expect(kinds).toContain('question')
    expect(kinds).toContain('ci-failure')
    expect(kinds).toContain('thread-failure')
    expect(kinds).toContain('pr-ready')
    expect(kinds).toContain('finished-turn')

    // Deduplication: tasks with higher-priority signals should NOT also emit duplicate finished-turn rows
    expect(
      model.items.filter((i) => i.taskId === 't-ci' && i.kind === 'finished-turn'),
    ).toHaveLength(0)
    expect(
      model.items.filter((i) => i.taskId === 't-ready' && i.kind === 'finished-turn'),
    ).toHaveLength(0)
    expect(
      model.items.filter((i) => i.taskId === 't-question' && i.kind === 'finished-turn'),
    ).toHaveLength(0)

    // Inline question options attached
    const qItem = model.items.find((i) => i.kind === 'question')!
    expect(qItem.question?.fieldId).toBe('strategy')
    expect(qItem.question?.choices.map((c) => c.label)).toEqual([
      'Expand-contract (Recommended)',
      'Direct cutover',
    ])

    // CI failure enriched with failing check names + repo + branch
    const ciItem = model.items.find((i) => i.kind === 'ci-failure')!
    expect(ciItem.subtitle).toContain('PR #418')
    expect(ciItem.subtitle).toContain('typecheck, jira-unit')
    expect(ciItem.repositoryName).toBe('dovo-studio')
    expect(ciItem.branch).toBe('feat/sample')

    // Enriched finished turn uses proofSummary instead of generic "Turn finished"
    const doneItem = model.items.find((i) => i.taskId === 't-done')!
    expect(doneItem.subtitle).toBe('Verified: 14 tests passed')
    expect(doneItem.changedFiles).toBe(1)

    // Snoozed task excluded from feed and surfaced in snoozedTasks for 1-click unsnooze
    expect(model.items.some((i) => i.taskId === 't-snoozed')).toBe(false)
    expect(model.snoozedTasks).toHaveLength(1)
    expect(model.snoozedTasks[0]!.taskId).toBe('t-snoozed')

    // Running work captures both live thread and live routine run
    expect(model.runningWork.map((r) => r.kind).sort()).toEqual(['routine', 'thread'])

    // Open pulls sorted with failing checks before ready PR
    expect(model.openPulls.map((p) => p.pull.number)).toEqual([418, 422])

    // Filter checks
    expect(matchesInboxItemFilter(ciItem, 'ci-pr')).toBe(true)
    expect(matchesInboxItemFilter(ciItem, 'failed')).toBe(true)
    expect(matchesInboxItemFilter(ciItem, 'needs-you')).toBe(true)
  })
})
