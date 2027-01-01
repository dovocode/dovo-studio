import { describe, expect, it } from 'vite-plus/test'
import type { LinearIssue } from '@dovo/protocol'
import {
  collectIssueParticipants,
  computeJobDurationMs,
  filterAndSortIssueComments,
  formatDurationDelta,
  formatIssueBranchName,
  formatIssueMarkdownLink,
  formatWorktreeCheckoutLabel,
  isLikelyBotAuthor,
  isPipelineComparisonRegression,
  readPersistedWorkPreferences,
  sortLinearIssues,
  sortProjectsByMode,
  toggleAssigneeInDraft,
  writePersistedWorkPreferences,
} from './work-refinements'

function memoryStorage() {
  const map = new Map<string, string>()
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v)
    },
  }
}

describe('work-refinements', () => {
  it('formats issue branch names and markdown links', () => {
    expect(formatIssueBranchName('123', 'Fix Safari OAuth redirect!')).toBe(
      'fix/123-fix-safari-oauth-redirect',
    )
    expect(formatIssueBranchName('ENG-42', 'Add retry backoff', '')).toBe(
      'eng-42-add-retry-backoff',
    )
    expect(
      formatIssueMarkdownLink('123', 'Fix [OAuth] flow', 'https://github.com/org/repo/issues/123'),
    ).toBe('[#123 Fix \\[OAuth\\] flow](https://github.com/org/repo/issues/123)')
  })

  it('filters and sorts issue comments and detects bot authors', () => {
    expect(isLikelyBotAuthor('dependabot[bot]')).toBe(true)
    expect(isLikelyBotAuthor('github-actions')).toBe(true)
    expect(isLikelyBotAuthor('dominic')).toBe(false)

    const comments = [
      { id: '1', author: 'alice', body: 'Initial repro steps' },
      { id: '2', author: 'dependabot[bot]', body: 'Bumped lodash' },
      { id: '3', author: 'bob', body: 'Confirmed repro on macOS' },
    ]
    const filtered = filterAndSortIssueComments(comments, {
      query: 'repro',
      order: 'newest',
      hideBots: true,
    })
    expect(filtered.map((c) => c.id)).toEqual(['3', '1'])
  })

  it('collects non-bot participants and toggles assignee handles', () => {
    const participants = collectIssueParticipants({ author: 'alice', assignees: ['bob'] }, [
      { author: 'renovate[bot]' },
      { author: 'carol' },
      { author: 'Alice' },
    ])
    expect(participants).toEqual(['alice', 'bob', 'carol'])
    expect(toggleAssigneeInDraft('alice, bob', 'carol')).toBe('alice, bob, carol')
    expect(toggleAssigneeInDraft('alice, bob', 'Bob')).toBe('alice')
  })

  it('sorts Linear issues by priority and identifier', () => {
    const items: LinearIssue[] = [
      {
        id: '1',
        identifier: 'ENG-10',
        title: 'Low item',
        url: 'https://linear.app/1',
        description: '',
        status: 'Todo',
        priority: 4,
      },
      {
        id: '2',
        identifier: 'ENG-2',
        title: 'No priority item',
        url: 'https://linear.app/2',
        description: '',
        status: 'Todo',
        priority: 0,
      },
      {
        id: '3',
        identifier: 'ENG-3',
        title: 'Urgent item',
        url: 'https://linear.app/3',
        description: '',
        status: 'Todo',
        priority: 1,
      },
    ]
    expect(sortLinearIssues(items, 'priority').map((i) => i.identifier)).toEqual([
      'ENG-3',
      'ENG-10',
      'ENG-2',
    ])
    expect(sortLinearIssues(items, 'identifier').map((i) => i.identifier)).toEqual([
      'ENG-2',
      'ENG-3',
      'ENG-10',
    ])
  })

  it('computes pipeline duration deltas and regressions', () => {
    const curr = computeJobDurationMs({
      startedAt: '2026-01-01T10:00:00Z',
      completedAt: '2026-01-01T10:03:14Z',
    })
    const prev = computeJobDurationMs({
      startedAt: '2026-01-01T09:00:00Z',
      completedAt: '2026-01-01T09:01:00Z',
    })
    expect(curr).toBe(194000)
    expect(prev).toBe(60000)
    expect(formatDurationDelta(curr! - prev!)).toBe('+2m 14s')
    expect(formatDurationDelta(-18000)).toBe('-18s')
    expect(formatDurationDelta(200)).toBe('0s')
    expect(isPipelineComparisonRegression({ failed: false, deltaMs: 5000 })).toBe(true)
    expect(isPipelineComparisonRegression({ failed: false, deltaMs: -5000 })).toBe(false)
    expect(isPipelineComparisonRegression({ failed: true, deltaMs: -5000 })).toBe(true)
  })

  it('persists work view preferences, worktree labels, and project sorting', () => {
    const store = memoryStorage()
    const defaults = {
      project: '',
      state: 'open',
      jiraLayout: 'list' as const,
      sort: 'updated',
      linked: 'all',
    }
    expect(readPersistedWorkPreferences(store, 'k1', defaults)).toEqual(defaults)
    writePersistedWorkPreferences(store, 'k1', {
      project: 'repo-1',
      state: 'closed',
      jiraLayout: 'board',
      sort: 'title',
      linked: 'linked',
    })
    expect(readPersistedWorkPreferences(store, 'k1', defaults)).toEqual({
      project: 'repo-1',
      state: 'closed',
      jiraLayout: 'board',
      sort: 'title',
      linked: 'linked',
    })

    expect(
      formatWorktreeCheckoutLabel({
        title: 'Fix auth',
        checkoutBranch: 'fix/auth',
        files: [{}, {}, {}],
      }),
    ).toBe('Fix auth · fix/auth · 3 changed')

    const usage = new Map([
      ['a', { working: 0, active: 1, threads: 2 }],
      ['b', { working: 2, active: 3, threads: 5 }],
      ['c', { working: 0, active: 4, threads: 4 }],
    ])
    const projects = [
      { id: 'c', name: 'Ceta' },
      { id: 'a', name: 'Alpha' },
      { id: 'b', name: 'Beta' },
    ]
    expect(sortProjectsByMode(projects, usage, 'active').map((p) => p.id)).toEqual(['b', 'c', 'a'])
    expect(sortProjectsByMode(projects, usage, 'name').map((p) => p.id)).toEqual(['a', 'b', 'c'])
  })
})
