import { pullDiscussionGroups } from '@dovo/protocol'
import type { AppPreferences, PullComment } from '@dovo/studio-core'

export type PullCommentOrder = AppPreferences['prCommentSortOrder']

/** Newest first moves whole discussions. Replies inside one stay in reading order. */
export function orderedDiscussionGroups(comments: readonly PullComment[], order: PullCommentOrder) {
  const groups = pullDiscussionGroups(comments)
  // A pending comment has no date yet, and it is the last thing the reviewer wrote.
  const time = (comment: PullComment) => (comment.date ? Date.parse(comment.date) : Infinity)
  const compare = (a: number, b: number) => (a === b ? 0 : a - b)
  if (order === 'oldest')
    return groups
      .map((group) => ({ group, at: time(group.comments[0]!) }))
      .sort((a, b) => compare(a.at, b.at))
      .map(({ group }) => group)
  return groups
    .map((group) => ({ group, at: Math.max(...group.comments.map(time)) }))
    .reverse()
    .sort((a, b) => compare(b.at, a.at))
    .map(({ group }) => group)
}
