import { pullDiscussionGroups, type PullComment } from '@dovo/protocol'
import type { MobilePreferences } from '../../../runtime/preferences/app-preferences'

/** Newest first moves whole discussions. Replies inside one stay in reading order. */
export function orderedDiscussionGroups(
  comments: readonly PullComment[],
  order: MobilePreferences['prCommentSortOrder'],
) {
  const groups = pullDiscussionGroups(comments)
  if (order === 'oldest') return groups
  // A draft has no date yet, and it is the last thing the reviewer wrote.
  const lastActivity = (group: (typeof groups)[number]) =>
    Math.max(
      ...group.comments.map((comment) => (comment.date ? Date.parse(comment.date) : Infinity)),
    )
  return groups
    .map((group) => ({ group, at: lastActivity(group) }))
    .reverse()
    .sort((a, b) => (a.at === b.at ? 0 : b.at - a.at))
    .map(({ group }) => group)
}
