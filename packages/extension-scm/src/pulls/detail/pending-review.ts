import { decode } from '@dovo/protocol'
import { Schema } from 'effect'
import { useCallback, useMemo } from 'react'
import { useWorkDraftText } from '../../work/work-drafts'

const reviewEventSchema = Schema.Literals(['COMMENT', 'APPROVE', 'REQUEST_CHANGES'])
const pendingReviewSchema = Schema.Struct({
  event: reviewEventSchema,
  /** The head commit that was open when the decision was made. Older drafts do not have it. */
  decisionHeadSha: Schema.optional(Schema.String),
  body: Schema.String,
  comments: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      /** The commit range whose line numbers this comment uses. */
      revision: Schema.String,
      path: Schema.String,
      side: Schema.Literals(['additions', 'deletions']),
      start: Schema.Int.check(Schema.isGreaterThan(0)),
      end: Schema.Int.check(Schema.isGreaterThan(0)),
      body: Schema.String,
    }),
  ),
})
export type PendingReview = typeof pendingReviewSchema.Type
export type PendingReviewComment = PendingReview['comments'][number]

export const emptyPendingReview: PendingReview = { event: 'COMMENT', body: '', comments: [] }

export function parsePendingReview(saved: string): PendingReview {
  if (!saved) return emptyPendingReview
  try {
    return decode(pendingReviewSchema, JSON.parse(saved))
  } catch {
    return emptyPendingReview
  }
}

export const serializePendingReview = (review: PendingReview) =>
  review.comments.length || review.body || review.event !== 'COMMENT' ? JSON.stringify(review) : ''

export function withDecision(
  { decisionHeadSha: _, ...review }: PendingReview,
  event: PendingReview['event'],
  headSha: string,
): PendingReview {
  return { ...review, event, ...(event !== 'COMMENT' && { decisionHeadSha: headSha }) }
}

/** An approval only covers the commit it was made on. Later commits need a new decision. */
export const approvalIsOutdated = (review: PendingReview, headSha: string) =>
  review.event === 'APPROVE' && review.decisionHeadSha !== headSha

/** Drops what the forge confirmed and keeps anything added or edited since. */
export function withoutSubmitted(current: PendingReview, submitted: PendingReview): PendingReview {
  const posted = new Set(submitted.comments.map((comment) => comment.id))
  const { event, decisionHeadSha, ...rest } = current
  const decided =
    event === submitted.event && decisionHeadSha === submitted.decisionHeadSha
      ? { event: 'COMMENT' as const }
      : { event, ...(decisionHeadSha && { decisionHeadSha }) }
  return {
    ...rest,
    ...decided,
    body: current.body === submitted.body ? '' : current.body,
    comments: current.comments.filter((comment) => !posted.has(comment.id)),
  }
}

/** A batched review in progress, saved on this device until the forge confirms it. */
export function usePendingReview(pullKey: string) {
  const [saved, setSaved] = useWorkDraftText(`pull-pending-review:${pullKey}`, 'body', '', true)
  const review = useMemo(() => parsePendingReview(saved), [saved])
  const update = useCallback(
    (edit: (current: PendingReview) => PendingReview) =>
      setSaved((current) => serializePendingReview(edit(parsePendingReview(current)))),
    [setSaved],
  )
  return [review, update] as const
}
