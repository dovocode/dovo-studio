import { decode } from '../../shared/schema.js'
import { describe, expect, it } from 'vite-plus/test'
import { pullSummarySchema, type PullComment, type PullDetail } from './pulls.js'
import {
  comparePulls,
  pullNextStep,
  pullRowSignals,
  latestPullReviews,
  matchesPull,
  pullChecks,
  pullDetailChecks,
  pullNeedsAttention,
  pullState,
  checkSignal,
  pullCommentSignal,
  pullMergeability,
  pullLabelChoices,
  matchesPullLabels,
  removePullLabel,
} from './pull-presentation.js'
const pull = decode(pullSummarySchema, {
  number: 7,
  title: 'Fix cancellation',
  url: 'https://github.com/test/repo/pull/7',
  state: 'open',
  draft: false,
  author: 'dominic',
  updatedAt: '2026-09-12T10:00:00Z',
  head: 'fix/cancel',
  base: 'main',
  labels: ['bug'],
})
describe('PR presentation', () => {
  it('counts each loaded PR once and keeps its selected label available to clear', () => {
    expect(
      pullLabelChoices(
        [pull, { labels: ['Bug', 'bug', 'docs'], labelColors: { bug: '#386c5f' } }],
        ['BUG', 'missing'],
      ),
    ).toEqual([
      { name: 'bug', count: 2, color: '#386c5f', selected: true },
      { name: 'docs', count: 1, selected: false },
      { name: 'missing', count: 0, selected: true },
    ])
  })
  it('matches every chosen label and clears a label regardless of case', () => {
    const selected = ['Bug', 'Docs']
    expect(matchesPullLabels({ labels: ['bug', 'docs', 'ui'] }, selected)).toBe(true)
    expect(matchesPullLabels({ labels: ['docs', 'ui'] }, selected)).toBe(false)
    expect(removePullLabel(selected, 'docs')).toEqual(['Bug'])
  })
  it('distinguishes conflict-free branches from actual merge readiness', () => {
    const detail: PullDetail['pull'] = {
      ...pull,
      headSha: 'a'.repeat(40),
      baseSha: 'b'.repeat(40),
      repositoryUrl: 'https://github.com/test/repo',
      body: '',
      additions: 0,
      deletions: 0,
      changedFiles: 0,
      mergeable: true,
      reviewers: [],
      assignees: [],
    }
    expect(pullMergeability(detail).label).toBe('No merge conflicts')
    expect(pullMergeability({ ...detail, draft: true }).label).toBe('Draft · not ready to merge')
    expect(pullMergeability({ ...detail, inMergeQueue: true }).label).toBe('In merge queue')
    expect(pullMergeability({ ...detail, mergeStateStatus: 'CLEAN' }).label).toBe('Ready to merge')
    expect(pullMergeability({ ...detail, mergeStateStatus: 'BLOCKED' }).label).toBe(
      'Blocked by repository requirements',
    )
    expect(pullMergeability({ ...detail, mergeStateStatus: 'BEHIND' }).label).toBe(
      'Branch update required',
    )
    expect(
      pullMergeability({ ...detail, mergeStateStatus: 'CLEAN', checksState: 'FAILURE' }).tone,
    ).toBe('danger')
    expect(
      pullMergeability({ ...detail, mergeStateStatus: 'CLEAN', reviewDecision: 'REVIEW_REQUIRED' })
        .label,
    ).toBe('Waiting for required reviews')
  })
  it('distinguishes review decisions from discussion and code feedback without relying on body text', () => {
    expect(
      pullCommentSignal({
        kind: 'review',
        state: 'APPROVED',
      }),
    ).toEqual({
      label: 'Approved',
      tone: 'positive',
    })
    expect(
      pullCommentSignal({
        kind: 'review',
        state: 'CHANGES_REQUESTED',
      }),
    ).toEqual({
      label: 'Changes requested',
      tone: 'danger',
    })
    expect(
      pullCommentSignal({
        kind: 'review',
        state: 'COMMENTED',
      }).label,
    ).toBe('Review comment')
    expect(
      pullCommentSignal({
        kind: 'review',
        state: 'DISMISSED',
      }).label,
    ).toBe('Review dismissed')
    expect(
      pullCommentSignal({
        kind: 'review',
        state: 'PENDING',
      }).tone,
    ).toBe('warning')
    expect(
      pullCommentSignal({
        kind: 'review',
        state: 'UNKNOWN',
      }).label,
    ).toBe('Review')
    expect(
      pullCommentSignal({
        kind: 'comment',
        state: 'APPROVED',
      }),
    ).toEqual({
      label: 'Discussion',
      tone: 'neutral',
    })
    expect(
      pullCommentSignal({
        kind: 'inline',
      }).label,
    ).toBe('Code comment')
    expect(
      pullCommentSignal({
        kind: 'inline',
        replyTo: 'first',
      }).label,
    ).toBe('Code reply')
  })
  it('distinguishes unknown, unavailable and absent checks', () => {
    expect(pullChecks(pull).label).toBe('CI status not loaded')
    expect(
      pullChecks({
        ...pull,
        checksState: null,
      }).label,
    ).toBe('No CI status reported')
    expect(
      pullChecks({
        ...pull,
        checksState: 'SUCCESS',
        statusError: 'Offline',
      }).label,
    ).toBe('CI status unavailable')
  })
  it('keeps provider CI status independent of individual check reports', () => {
    const detail = { checks: [], pull: { checksState: 'FAILURE' } }
    expect(pullDetailChecks(detail)).toEqual({
      label: 'No check reports returned',
      tone: 'neutral',
    })
    expect(pullChecks({ ...pull, checksState: 'FAILURE' })).toEqual({
      label: 'CI status: failed',
      tone: 'danger',
    })
    expect(pullDetailChecks({ checks: [{ name: 'Tests', status: 'SUCCESS' }] })).toEqual({
      label: '1 check passed',
      tone: 'positive',
    })
    expect(pullDetailChecks({ checks: [{ name: 'Tests', status: 'FAILURE' }] })).toEqual({
      label: '1 failed',
      tone: 'danger',
    })
    expect(pullDetailChecks({ checks: [{ name: 'Tests', status: 'UNKNOWN' }] })).toEqual({
      label: '1 check reported',
      tone: 'neutral',
    })
  })
  it('reads provider CI strings without inventing unknown outcomes', () => {
    expect(pullChecks({ ...pull, checksState: 'failed' })).toEqual({
      label: 'CI status: failed',
      tone: 'danger',
    })
    expect(pullChecks({ ...pull, checksState: 'running' })).toEqual({
      label: 'CI status: running',
      tone: 'warning',
    })
    expect(pullChecks({ ...pull, checksState: 'unknown' })).toEqual({
      label: 'CI status: unknown',
      tone: 'neutral',
    })
  })
  it('prioritizes open actionable PRs without claiming all open PRs need attention', () => {
    const failed = {
      ...pull,
      checksState: 'FAILURE',
      updatedAt: '2026-09-11T10:00:00Z',
    }
    expect([pull, failed].sort(comparePulls)[0]).toBe(failed)
    expect(
      pullNeedsAttention({
        ...failed,
        state: 'merged',
      }),
    ).toBe(false)
    expect(
      pullNeedsAttention({
        ...pull,
        reviewDecision: 'REVIEW_REQUIRED',
      }),
    ).toBe(false)
    expect(
      pullNeedsAttention({
        ...pull,
        reviewDecision: 'CHANGES_REQUESTED',
      }),
    ).toBe(true)
    expect(comparePulls(pull, failed, false)).toBeLessThan(0)
  })
  it('shows terminal state even if a closed PR was a draft', () => {
    expect(
      pullState({
        ...pull,
        draft: true,
        state: 'closed',
      }).label,
    ).toBe('Closed')
  })
  it('searches repositories, numbers, people and branches with multiple terms', () => {
    expect(matchesPull(pull, 'studio', 'studio #7 fix/cancel dominic')).toBe(true)
    expect(matchesPull(pull, 'studio', 'studio #007 fix/cancel dominic')).toBe(true)
    expect(matchesPull(pull, 'studio', '007')).toBe(true)
    expect(matchesPull(pull, 'studio', '#070')).toBe(false)
    expect(matchesPull(pull, 'studio', 'studio absent')).toBe(false)
  })
  it('uses the latest decisive review even when comments arrive out of order', () => {
    const review: PullComment = {
      id: '1',
      author: 'reviewer',
      body: '',
      date: '2026-09-12T10:00:00Z',
      url: pull.url,
      kind: 'review',
      state: 'APPROVED',
    }
    expect(
      latestPullReviews([
        {
          ...review,
          id: '2',
          date: '2026-09-12T11:00:00Z',
          state: 'DISMISSED',
        },
        review,
        {
          ...review,
          id: '3',
          date: '2026-09-12T12:00:00Z',
          state: 'COMMENTED',
        },
      ])[0].state,
    ).toBe('DISMISSED')
  })
  it('does not count skipped checks as passed or pending', () => {
    expect(checkSignal('success').tone).toBe('positive')
    expect(checkSignal('failed')).toEqual({ label: 'Failed', tone: 'danger' })
    expect(checkSignal('running')).toEqual({ label: 'Running', tone: 'warning' })
    expect(checkSignal('SKIPPED').tone).toBe('neutral')
    expect(checkSignal('TIMED_OUT').tone).toBe('danger')
    expect(checkSignal('IN_PROGRESS').tone).toBe('warning')
  })
})
it('prioritizes my review requests and my blocked PRs before other work', () => {
  const review = {
    ...pull,
    viewerReviewRequested: true,
  }
  const mine = {
    ...pull,
    viewerIsAuthor: true,
    checksState: 'FAILURE',
  }
  const other = {
    ...pull,
    viewerIsAuthor: false,
    checksState: 'FAILURE',
  }
  expect([other, mine, review].sort(comparePulls)).toEqual([review, mine, other])
  expect(pullNextStep(review).label).toBe('Your review requested')
  expect(pullNextStep(mine).label).toBe('Fix failing CI')
  expect(
    pullNeedsAttention({
      ...review,
      draft: true,
    }),
  ).toBe(false)
  expect(
    pullNeedsAttention({
      ...review,
      state: 'closed',
    }),
  ).toBe(false)
})
it('does not promise merge readiness or trust unavailable statuses', () => {
  expect(
    pullNextStep({
      ...pull,
      viewerIsAuthor: true,
      checksState: 'SUCCESS',
      reviewDecision: 'APPROVED',
    }).label,
  ).toBe('Review merge readiness')
  expect(
    pullNextStep({
      ...pull,
      statusError: 'Offline',
      viewerReviewRequested: true,
    }).label,
  ).toBe('Refresh unavailable status')
})
describe('pullRowSignals', () => {
  const labels = (extra: Partial<typeof pull>) =>
    pullRowSignals({ ...pull, ...extra }).map((signal) => signal.label)

  it.each([
    [
      'names failing CI and a missing review once',
      { checksState: 'FAILURE', reviewDecision: 'REVIEW_REQUIRED', viewerIsAuthor: true },
      ['CI status: failed', 'Review required'],
    ],
    [
      'names requested changes once',
      { checksState: 'SUCCESS', reviewDecision: 'CHANGES_REQUESTED' },
      ['CI status: passed', 'Changes requested'],
    ],
    [
      'adds a review someone asked you for',
      { checksState: 'PENDING', reviewDecision: 'REVIEW_REQUIRED', viewerReviewRequested: true },
      ['CI status: pending', 'Review required', 'Your review requested'],
    ],
    [
      'adds the merge check once a pull request can go in',
      { checksState: 'SUCCESS', reviewDecision: 'APPROVED' },
      ['CI status: passed', 'Approved', 'Review merge readiness'],
    ],
    [
      'reports a failed read once instead of once per status',
      { statusError: 'Offline', viewerReviewRequested: true },
      ['Status unavailable · refresh to retry', 'Your review requested'],
    ],
    [
      'shows nothing before a status arrives',
      { checksState: undefined, reviewDecision: undefined },
      [],
    ],
    [
      'does not ask for action on a draft',
      { draft: true, checksState: 'SUCCESS', reviewDecision: 'APPROVED' },
      ['CI status: passed', 'Approved'],
    ],
  ])('%s', (_name, extra, expected) => {
    expect(labels(extra as Partial<typeof pull>)).toEqual(expected)
  })
})

it('keeps Azure waiting-for-author actionable for its author without treating it as a rejection', () => {
  const mine = {
    ...pull,
    provider: 'azure-devops' as const,
    viewerIsAuthor: true,
    reviewDecision: 'WAITING_FOR_AUTHOR',
  }
  const other = {
    ...mine,
    viewerIsAuthor: false,
  }
  expect(pullNextStep(mine)).toEqual({
    label: 'Respond to review feedback',
    tone: 'warning',
  })
  expect(pullNextStep(other)).toEqual({
    label: 'Waiting for author',
    tone: 'neutral',
  })
  expect(pullNeedsAttention(mine)).toBe(true)
  expect(pullNeedsAttention(other)).toBe(false)
  expect([other, mine].sort(comparePulls)).toEqual([mine, other])
  expect(
    pullCommentSignal({
      kind: 'review',
      state: 'WAITING_FOR_AUTHOR',
    }).tone,
  ).toBe('warning')
})
it('includes approval with suggestions when suggesting a merge-readiness review', () => {
  const approved = {
    ...pull,
    viewerIsAuthor: true,
    reviewDecision: 'APPROVED_WITH_SUGGESTIONS',
    checksState: 'SUCCESS',
  }
  expect(pullNextStep(approved).label).toBe('Review merge readiness')
  expect(pullNeedsAttention(approved)).toBe(true)
  expect(
    pullCommentSignal({
      kind: 'review',
      state: 'APPROVED_WITH_SUGGESTIONS',
    }).label,
  ).toBe('Approved with suggestions')
})
