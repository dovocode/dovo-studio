import { describe, expect, it } from 'vite-plus/test'
import type { PullDetail } from '@dovo/protocol'
import { pullActionOptions as options } from './pull-action-options'

const waiting = { label: 'Waiting for required reviews', tone: 'warning' } as const
const pullActionOptions = (detail: PullDetail) => options(detail, waiting)

const detail: PullDetail = {
  pull: {
    number: 12,
    title: 'Keep the conversation draft',
    url: 'https://github.com/dovo/studio/pull/12',
    repositoryUrl: 'https://github.com/dovo/studio',
    state: 'open',
    draft: false,
    author: 'dominic',
    updatedAt: '2026-09-20T10:00:00Z',
    head: 'fix/draft',
    base: 'main',
    headSha: 'a'.repeat(40),
    baseSha: 'b'.repeat(40),
    body: '',
    labels: [],
    additions: 1,
    deletions: 0,
    changedFiles: 1,
    mergeable: true,
    reviewers: [],
    assignees: [],
  },
  comments: [],
  files: [],
  checks: [],
  warnings: [],
  capabilities: {
    actions: [
      'comment',
      'review',
      'edit',
      'reviewers',
      'merge',
      'close',
      'reopen',
      'reply',
      'resolve',
    ],
    reviewDecisions: ['comment', 'approve', 'request-changes'],
    mergeMethods: ['squash'],
  },
}

describe('mobile PR action placement', () => {
  it('labels lifecycle actions from the current state and never offers immediate merge for drafts', () => {
    const capabilities = {
      reviewDecisions: [],
      mergeMethods: ['squash'] as const,
      actions: ['draft', 'auto-merge', 'merge'] as const,
    }
    const options = pullActionOptions({
      ...detail,
      pull: { ...detail.pull, draft: true },
      capabilities: {
        ...capabilities,
        mergeMethods: [...capabilities.mergeMethods],
        actions: [...capabilities.actions],
      },
    })
    expect(options.primary).toEqual({ action: 'draft', label: 'Mark ready for review' })
    expect(options.secondary).toEqual([])
    const enabled = pullActionOptions({
      ...detail,
      pull: { ...detail.pull, autoMergeEnabled: true },
      capabilities: {
        ...capabilities,
        mergeMethods: [...capabilities.mergeMethods],
        actions: ['draft', 'auto-merge'],
      },
    })
    expect(enabled.secondary).toEqual([
      { action: 'draft', label: 'Convert to draft' },
      { action: 'auto-merge', label: 'Disable auto-merge' },
    ])
  })
  it('keeps Review primary and puts supported secondary actions in one menu', () => {
    const options = pullActionOptions(detail)
    expect(options.primary?.action).toBe('review')
    expect(options.secondary.map(({ action }) => action)).toEqual([
      'comment',
      'edit',
      'reviewers',
      'merge',
      'close',
    ])
  })

  it('makes Merge primary once the PR is ready, and keeps Review in the menu', () => {
    const ready = options(detail, { label: 'Ready to merge', tone: 'positive' })
    expect(ready.primary?.action).toBe('merge')
    expect(ready.secondary.map(({ action }) => action)).toContain('review')
  })

  it('never offers merge or review without supported methods or decisions', () => {
    const options = pullActionOptions({
      ...detail,
      capabilities: {
        actions: ['review', 'merge', 'comment', 'close'],
        reviewDecisions: [],
        mergeMethods: [],
      },
    })
    expect(options.primary?.action).toBe('comment')
    expect(options.secondary.map(({ action }) => action)).toEqual(['close'])
  })

  it('allows a closed PR to reopen, but never offers reopening or merging a merged PR', () => {
    const closed = pullActionOptions({ ...detail, pull: { ...detail.pull, state: 'closed' } })
    expect(closed.primary?.action).toBe('reopen')
    expect(closed.secondary.map(({ action }) => action)).toEqual(['comment'])
    const merged = pullActionOptions({ ...detail, pull: { ...detail.pull, state: 'merged' } })
    expect(merged.primary?.action).toBe('comment')
    expect(merged.secondary).toEqual([])
  })

  it('does not promote a destructive action when a provider only supports closing', () => {
    const options = pullActionOptions({
      ...detail,
      capabilities: { actions: ['close'], reviewDecisions: [], mergeMethods: [] },
    })
    expect(options.primary).toBeUndefined()
    expect(options.secondary).toEqual([{ action: 'close', label: 'Close PR' }])
  })

  it('does not invent actions before provider capabilities are known', () => {
    expect(pullActionOptions({ ...detail, capabilities: undefined })).toEqual({
      primary: undefined,
      secondary: [],
    })
  })
})

it('offers the supported server Update branch action for an open PR only', () => {
  const open: PullDetail = {
    ...detail,
    capabilities: { actions: ['update-branch'], mergeMethods: [], reviewDecisions: [] },
  }
  expect(pullActionOptions(open).secondary).toEqual([
    { action: 'update-branch', label: 'Update branch' },
  ])
  expect(pullActionOptions({ ...open, pull: { ...open.pull, state: 'closed' } }).secondary).toEqual(
    [],
  )
})
