import { expect, it } from 'vite-plus/test'
import type { PullComment } from '@dovo/protocol'
import { orderedDiscussionGroups } from './pull-comment-order'

const comment = (id: string, date: string, extra: Partial<PullComment> = {}): PullComment => ({
  id,
  author: 'reviewer',
  body: id,
  url: `https://example.com/${id}`,
  kind: 'comment',
  date,
  ...extra,
})
const discussion = [
  comment('first', '2026-12-01T10:00:00Z'),
  comment('question', '2026-12-02T10:00:00Z', { kind: 'inline', threadId: 'thread' }),
  comment('second', '2026-12-03T10:00:00Z'),
  comment('answer', '2026-12-04T10:00:00Z', { kind: 'inline', threadId: 'thread' }),
]
const ids = (order: 'oldest' | 'newest', comments = discussion) =>
  orderedDiscussionGroups(comments, order).map((group) => group.comments.map(({ id }) => id))

it('keeps the order of the pull request when the oldest comes first', () => {
  expect(ids('oldest')).toEqual([['first'], ['question', 'answer'], ['second']])
})

it('starts with the discussion that changed last and keeps its replies in reading order', () => {
  expect(ids('newest')).toEqual([['question', 'answer'], ['second'], ['first']])
})

it('puts an unsent review comment before everything else', () => {
  expect(ids('newest', [comment('draft', ''), ...discussion])[0]).toEqual(['draft'])
})
