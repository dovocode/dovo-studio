import { expect, it } from 'vite-plus/test'
import { pullMainAction } from './pull-main-action.js'
import type { PullAction } from '../forges/forges.js'

const all: PullAction['action'][] = [
  'comment',
  'review',
  'draft',
  'auto-merge',
  'update-branch',
  'merge',
  'reopen',
]
const open = { state: 'open', draft: false } as const
const ready = { label: 'Ready to merge', tone: 'positive' } as const
const failed = { label: 'CI failed', tone: 'danger' } as const

it('offers Merge only when nothing reports a failure', () => {
  expect(pullMainAction(open, { headline: ready, available: all })).toBe('merge')
  expect(pullMainAction(open, { headline: failed, available: all })).toBe('review')
  expect(pullMainAction(open, { headline: ready, failing: true, available: all })).toBe('review')
})

it('names the step that unblocks a draft, an outdated branch and a closed PR', () => {
  expect(
    pullMainAction(
      { ...open, draft: true },
      { headline: { label: 'Draft · not ready to merge', tone: 'neutral' }, available: all },
    ),
  ).toBe('draft')
  expect(
    pullMainAction(open, {
      headline: { label: 'Branch update required', tone: 'warning' },
      available: all,
    }),
  ).toBe('update-branch')
  const closed = { label: 'Pull request closed', tone: 'neutral' } as const
  expect(pullMainAction({ ...open, state: 'closed' }, { headline: closed, available: all })).toBe(
    'reopen',
  )
  expect(
    pullMainAction({ ...open, state: 'merged' }, { headline: closed, available: all }),
  ).toBeUndefined()
})

it('falls back to Review when the server does not support the next step', () => {
  expect(pullMainAction(open, { headline: ready, available: ['comment', 'review'] })).toBe('review')
  expect(pullMainAction(open, { headline: ready, available: ['comment'] })).toBeUndefined()
})
