import { describe, expect, it } from 'vite-plus/test'
import type { Automation, JobRun } from '@dovo/protocol'
import {
  automationTriggerKinds,
  compareAutomationRuns,
  filterAutomationRuns,
  formatDurationDelta,
  formatRunSummaryMarkdown,
  isSlowRunOutlier,
  medianRunDurationMs,
  previewAutomationSchedule,
  readJobsFilterPrefs,
  seedDryRunFieldsFromRun,
  supportedIanaTimezones,
  validateJsonText,
  writeJobsFilterPrefs,
} from './automation-refinements'

const sampleFlow: Automation = {
  id: 'flow-1',
  name: 'Nightly build',
  enabled: true,
  nodes: [
    {
      id: 'n-trigger',
      type: 'automation',
      position: { x: 0, y: 0 },
      data: {
        kind: 'trigger',
        label: 'Weekday schedule',
        trigger: 'schedule',
        schedule: '0 9 * * 1-5',
        timezone: 'UTC',
        repositoryId: '',
        agentId: '',
        objective: '',
      },
    },
    {
      id: 'n-task',
      type: 'automation',
      position: { x: 0, y: 120 },
      data: {
        kind: 'task',
        label: 'Run tests',
        trigger: 'manual',
        schedule: '',
        timezone: '',
        repositoryId: 'repo-1',
        agentId: 'agent-1',
        objective: 'Run pnpm test',
      },
    },
  ],
  edges: [{ id: 'e-1', source: 'n-trigger', target: 'n-task' }],
}

function makeRun(patch: Partial<JobRun> & { id: string }): JobRun {
  return {
    automationId: 'flow-1',
    status: 'completed',
    createdAt: '2026-11-16T09:00:00.000Z',
    updatedAt: '2026-11-16T09:00:30.000Z',
    finishedAt: '2026-11-16T09:00:30.000Z',
    completedNodes: ['n-trigger', 'n-task'],
    taskIds: [],
    steps: [
      {
        nodeId: 'n-trigger',
        label: 'Weekday schedule',
        kind: 'trigger',
        status: 'completed',
        attempt: 1,
        startedAt: '2026-11-16T09:00:00.000Z',
        finishedAt: '2026-11-16T09:00:02.000Z',
      },
      {
        nodeId: 'n-task',
        label: 'Run tests',
        kind: 'task',
        status: 'completed',
        attempt: 1,
        startedAt: '2026-11-16T09:00:02.000Z',
        finishedAt: '2026-11-16T09:00:30.000Z',
      },
    ],
    ...patch,
  }
}

describe('Wave 1 automation refinements', () => {
  it('filters runs by status and trigger text', () => {
    const runs = [
      makeRun({ id: 'r1', status: 'completed', scheduledFor: '2026-11-16T09:00:00.000Z' }),
      makeRun({
        id: 'r2',
        status: 'failed',
        error: 'Timeout waiting for DB',
        mcpEvent: {
          server: 'github',
          name: 'pr.opened',
          eventId: 'evt-1',
          timestamp: '2026-11-16T09:00:00.000Z',
        },
      }),
      makeRun({ id: 'r3', status: 'waiting' }),
    ]
    expect(filterAutomationRuns(runs, 'failed', '').map((r) => r.id)).toEqual(['r2'])
    expect(filterAutomationRuns(runs, 'all', 'github').map((r) => r.id)).toEqual(['r2'])
    expect(filterAutomationRuns(runs, 'waiting', '').map((r) => r.id)).toEqual(['r3'])
  })

  it('computes median run duration and flags 2x slow outliers', () => {
    const now = Date.parse('2026-11-16T09:10:00.000Z')
    const runs = [
      makeRun({ id: 'r1', finishedAt: '2026-11-16T09:00:20.000Z' }),
      makeRun({ id: 'r2', finishedAt: '2026-11-16T09:00:30.000Z' }),
      makeRun({ id: 'r3', finishedAt: '2026-11-16T09:00:40.000Z' }),
      makeRun({ id: 'slow', finishedAt: '2026-11-16T09:01:30.000Z' }),
    ]
    const median = medianRunDurationMs(runs, now)
    expect(median).toBe(35_000)
    expect(isSlowRunOutlier(runs[3]!, median, now)).toBe(true)
    expect(isSlowRunOutlier(runs[1]!, median, now)).toBe(false)
  })

  it('compares two runs and flags regressions and duration deltas', () => {
    const now = Date.parse('2026-11-16T09:10:00.000Z')
    const baseline = makeRun({ id: 'base' })
    const failed = makeRun({
      id: 'curr',
      status: 'failed',
      finishedAt: '2026-11-16T09:01:00.000Z',
      steps: [
        baseline.steps![0]!,
        {
          ...baseline.steps![1]!,
          status: 'failed',
          finishedAt: '2026-11-16T09:01:00.000Z',
        },
      ],
    })
    const cmp = compareAutomationRuns(failed, baseline, sampleFlow, now)
    expect(cmp.totalDeltaMs).toBe(30_000)
    expect(formatDurationDelta(cmp.totalDeltaMs!)).toBe('+30s')
    expect(cmp.rows[1]?.regressed).toBe(true)
    expect(cmp.rows[1]?.deltaMs).toBe(30_000)
  })

  it('validates and formats JSON cleanly', () => {
    expect(validateJsonText('{"b":1,"a":2}')).toEqual({
      valid: true,
      formatted: '{\n  "b": 1,\n  "a": 2\n}',
    })
    const invalid = validateJsonText('{bad}')
    expect(invalid.valid).toBe(false)
  })

  it('seeds dry-run fields from a past run and formats Markdown summaries', () => {
    const run = makeRun({
      id: 'r-seed',
      scheduledFor: '2026-11-16T09:00:00.000Z',
      mcpEvent: {
        server: 'linear',
        name: 'issue.created',
        eventId: 'evt-2',
        timestamp: '2026-11-16T09:00:00.000Z',
      },
    })
    const seeded = seedDryRunFieldsFromRun(sampleFlow, run)
    expect(seeded.scheduledFor).toBe('2026-11-16T09:00:00.000Z')
    expect(seeded.payload).toContain('issue.created')

    const md = formatRunSummaryMarkdown(
      sampleFlow,
      run,
      run.steps!,
      [],
      Date.parse('2026-11-16T09:05:00.000Z'),
    )
    expect(md).toContain('## Automation run: Nightly build')
    expect(md).toContain('Run tests')
  })

  it('previews cron schedules and persists fleet filter preferences', () => {
    const preview = previewAutomationSchedule('0 9 * * 1-5', 'UTC', 3)
    expect(preview.error).toBe('')
    expect(preview.runs).toHaveLength(3)
    expect(automationTriggerKinds(sampleFlow)).toEqual(['schedule'])
    expect(supportedIanaTimezones().length).toBeGreaterThan(10)

    const map = new Map<string, string>()
    const storage = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
    }
    writeJobsFilterPrefs(storage, {
      search: 'nightly',
      attentionOnly: true,
      computerId: 'mac-1',
      triggerKind: 'schedule',
      enabledFilter: 'paused',
    })
    expect(readJobsFilterPrefs(storage)).toEqual({
      search: 'nightly',
      attentionOnly: true,
      computerId: 'mac-1',
      triggerKind: 'schedule',
      enabledFilter: 'paused',
    })
  })
})
