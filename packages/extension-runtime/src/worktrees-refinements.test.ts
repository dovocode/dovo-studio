import { describe, expect, it } from 'vite-plus/test'
import {
  filterAndSortWorktrees,
  reconcileSelectedWorktrees,
  totalReclaimableBytes,
  type WorktreeItem,
} from './worktrees-refinements'

const sample: WorktreeItem[] = [
  {
    path: '/wt/repo-b/feat-1',
    branch: 'feat/one',
    repositoryName: 'repo-b',
    state: 'active',
    dirty: false,
    sizeBytes: 1024 * 1024 * 50,
    taskTitle: 'Active task',
  },
  {
    path: '/wt/repo-a/old-orphan',
    branch: 'fix/orphan',
    repositoryName: 'repo-a',
    state: 'missing',
    dirty: false,
    sizeBytes: 1024 * 1024 * 120,
    taskTitle: 'Orphan task',
  },
  {
    path: '/wt/repo-a/archived-clean',
    branch: 'chore/clean',
    repositoryName: 'repo-a',
    state: 'archived',
    dirty: false,
    sizeBytes: 1024 * 1024 * 30,
    taskTitle: 'Archived task',
  },
] as WorktreeItem[]

describe('worktrees-refinements', () => {
  it('filters by query and sorts by size, path, or status', () => {
    expect(
      filterAndSortWorktrees(sample, { query: 'repo-a', orphanedOnly: false, sort: 'size' }).map(
        (w) => w.branch,
      ),
    ).toEqual(['fix/orphan', 'chore/clean'])

    expect(
      filterAndSortWorktrees(sample, { query: '', orphanedOnly: false, sort: 'path' }).map(
        (w) => w.path,
      ),
    ).toEqual(['/wt/repo-a/archived-clean', '/wt/repo-a/old-orphan', '/wt/repo-b/feat-1'])

    expect(
      filterAndSortWorktrees(sample, { query: '', orphanedOnly: true, sort: 'status' }).map(
        (w) => w.branch,
      ),
    ).toEqual(['fix/orphan'])
  })

  it('totals reclaimable bytes and reconciles selected paths', () => {
    expect(totalReclaimableBytes(sample.slice(1))).toBe(1024 * 1024 * 150)
    expect(
      reconcileSelectedWorktrees(
        ['/wt/repo-a/old-orphan', '/wt/repo-b/feat-1'],
        ['/wt/repo-a/old-orphan', '/wt/repo-a/archived-clean'],
      ),
    ).toEqual(['/wt/repo-a/old-orphan'])
  })
})
