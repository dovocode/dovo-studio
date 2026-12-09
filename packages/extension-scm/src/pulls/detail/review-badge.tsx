import { pullCommentSignal, type PullComment } from '@dovo/studio-core'
import {
  CircleCheck,
  CircleAlert,
  Clock3,
  Code2,
  MessageSquare,
  MessageSquareText,
  CircleSlash,
} from 'lucide-react'

export function ReviewBadge({ comment }: { comment: PullComment }) {
  const signal = pullCommentSignal(comment)
  const Icon =
    comment.kind === 'inline'
      ? Code2
      : comment.kind === 'comment'
        ? MessageSquare
        : comment.state === 'APPROVED'
          ? CircleCheck
          : comment.state === 'CHANGES_REQUESTED'
            ? CircleAlert
            : comment.state === 'DISMISSED'
              ? CircleSlash
              : comment.state === 'PENDING'
                ? Clock3
                : MessageSquareText
  const color =
    signal.tone === 'positive'
      ? 'border-status-success/25 bg-status-success/10 text-status-success'
      : signal.tone === 'danger'
        ? 'border-status-error/25 bg-status-error/10 text-status-error'
        : signal.tone === 'warning'
          ? 'border-status-warning/25 bg-status-warning/10 text-status-warning'
          : 'border-border-hairline bg-surface-l2 text-ink-secondary'
  return (
    <span
      className={`inline-flex max-w-full items-center gap-1 rounded-full border px-2 py-0.5 text-[0.6875rem] font-medium leading-snug ${color}`}
    >
      <Icon aria-hidden className="size-3 shrink-0" />
      {signal.label}
    </span>
  )
}
