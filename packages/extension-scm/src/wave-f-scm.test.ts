import { describe, expect, it } from 'vite-plus/test'
import {
  lowestMergeReadyStackMember,
  pullStackMemberStatus,
  pullStacks,
  type ForgePipelineJob,
  type LinearIssue,
  type PullSummary,
} from '@dovo/protocol'
import { findFirstFailedPipelineJob, findPipelineCriticalPath } from './work/pipeline-graph'
import { pullMatchesQuickPreset } from './pulls/list/view'
import {
  filterLinearIssues,
  readLinearFilterState,
  writeLinearFilterState,
} from './work/linear-issues'

function makePull(
  number: number,
  head: string,
  base: string,
  overrides: Partial<PullSummary> = {},
): PullSummary {
  return {
    number,
    head,
    base,
    title: `PR ${number}`,
    url: `https://github.com/acme/repo/pull/${number}`,
    state: 'open',
    draft: false,
    author: 'dominic',
    updatedAt: '2026-06-01T10:00:00.000Z',
    labels: [],
    ...overrides,
  }
}

describe('Wave F SCM helpers', () => {
  it('computes critical path and first failed job in pipeline graph', () => {
    const columns = [
      [{ id: 'build', name: 'build', needs: [], jobIds: ['j-build'] }],
      [
        { id: 'unit', name: 'unit', needs: ['build'], jobIds: ['j-unit'] },
        { id: 'e2e', name: 'e2e', needs: ['build'], jobIds: ['j-e2e'] },
      ],
      [{ id: 'deploy', name: 'deploy', needs: ['unit', 'e2e'], jobIds: ['j-deploy'] }],
    ]
    const jobs: ForgePipelineJob[] = [
      {
        id: 'j-build',
        name: 'build',
        status: 'success',
        url: 'https://example.com/jobs/j-build',
        startedAt: '2026-06-01T10:00:00.000Z',
        completedAt: '2026-06-01T10:01:00.000Z',
      },
      {
        id: 'j-unit',
        name: 'unit',
        status: 'failure',
        url: 'https://example.com/jobs/j-unit',
        startedAt: '2026-06-01T10:01:00.000Z',
        completedAt: '2026-06-01T10:02:00.000Z',
      },
      {
        id: 'j-e2e',
        name: 'e2e',
        status: 'success',
        url: 'https://example.com/jobs/j-e2e',
        startedAt: '2026-06-01T10:01:00.000Z',
        completedAt: '2026-06-01T10:06:00.000Z',
      },
      {
        id: 'j-deploy',
        name: 'deploy',
        status: 'success',
        url: 'https://example.com/jobs/j-deploy',
        startedAt: '2026-06-01T10:06:00.000Z',
        completedAt: '2026-06-01T10:07:00.000Z',
      },
    ]
    const now = Date.parse('2026-06-01T10:10:00.000Z')
    const critical = findPipelineCriticalPath(columns, jobs, now)
    expect([...critical.nodeIds]).toEqual(['deploy', 'e2e', 'build'])
    expect(critical.edgeKeys.has('build:e2e')).toBe(true)
    expect(critical.edgeKeys.has('e2e:deploy')).toBe(true)
    expect(critical.totalMs).toBe(7 * 60 * 1000)

    const failed = findFirstFailedPipelineJob(columns, jobs)
    expect(failed).toEqual({ nodeId: 'unit', jobId: 'j-unit', jobName: 'unit' })
  })

  it('derives stack member pills and lowest merge-ready PR in stack', () => {
    const stacks = pullStacks([
      makePull(10, 'feat/base', 'main', { checksState: 'success', reviewDecision: 'APPROVED' }),
      makePull(11, 'feat/child', 'feat/base', {
        checksState: 'failure',
        reviewDecision: 'CHANGES_REQUESTED',
      }),
    ])
    const stack = stacks.get(11)!
    expect(lowestMergeReadyStackMember(stack)).toBe(10)
    expect(pullStackMemberStatus(stack.members[0]!)).toMatchObject({
      checksTone: 'success',
      reviewTone: 'success',
      hasConflict: false,
    })
    expect(pullStackMemberStatus(stack.members[1]!)).toMatchObject({
      checksTone: 'danger',
      reviewTone: 'danger',
    })
    // If base PR has a merge conflict in current detail, nothing in the stack is ready to merge.
    expect(
      lowestMergeReadyStackMember(stack, {
        number: 10,
        checksState: 'success',
        reviewDecision: 'APPROVED',
        mergeable: false,
      }),
    ).toBeNull()
  })

  it('matches PR list quick presets accurately', () => {
    const ready = makePull(1, 'a', 'main', { checksState: 'success', reviewDecision: 'APPROVED' })
    const blocked = makePull(2, 'b', 'main', {
      checksState: 'success',
      reviewDecision: 'CHANGES_REQUESTED',
    })
    const requested = makePull(3, 'c', 'main', { viewerReviewRequested: true })

    expect(pullMatchesQuickPreset(ready, 'ready-to-merge')).toBe(true)
    expect(pullMatchesQuickPreset(blocked, 'ready-to-merge')).toBe(false)
    expect(pullMatchesQuickPreset(blocked, 'needs-re-review')).toBe(true)
    expect(pullMatchesQuickPreset(requested, 'needs-re-review')).toBe(true)
  })

  it('filters Linear issues by assignee, priority, and label and persists filter state', () => {
    const items: LinearIssue[] = [
      {
        id: '1',
        identifier: 'ENG-1',
        title: 'Fix sync',
        url: 'https://linear.app/acme/issue/ENG-1',
        description: '',
        status: 'In Progress',
        assignee: 'Dominic',
        priority: 1,
        priorityLabel: 'Urgent',
        labels: ['bug', 'sync'],
      },
      {
        id: '2',
        identifier: 'ENG-2',
        title: 'Docs pass',
        url: 'https://linear.app/acme/issue/ENG-2',
        description: '',
        status: 'Todo',
        priority: 3,
        labels: ['docs'],
      },
    ]
    expect(
      filterLinearIssues(items, {
        status: 'all',
        assignee: 'Dominic',
        priority: '1',
        label: 'sync',
      }).map((i) => i.identifier),
    ).toEqual(['ENG-1'])
    expect(
      filterLinearIssues(items, {
        status: 'all',
        assignee: '__unassigned__',
        priority: 'all',
        label: 'all',
      }).map((i) => i.identifier),
    ).toEqual(['ENG-2'])

    const map = new Map<string, string>()
    const storage = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
    }
    writeLinearFilterState(storage, 'src-1', {
      status: 'Todo',
      assignee: 'Dominic',
      priority: '2',
      label: 'bug',
    })
    expect(readLinearFilterState(storage, 'src-1')).toEqual({
      status: 'Todo',
      assignee: 'Dominic',
      priority: '2',
      label: 'bug',
    })
  })
})
