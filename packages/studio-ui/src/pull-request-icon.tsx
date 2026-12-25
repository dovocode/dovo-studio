import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft } from 'lucide-react'
import { cn } from './lib/utils'

export function pullRequestIconTone(state?: string, draft?: boolean) {
  return state === 'merged'
    ? 'text-status-done'
    : state === 'closed'
      ? 'text-status-error'
      : draft || state !== 'open'
        ? 'text-muted-foreground'
        : 'text-status-success'
}

export function PullRequestIcon({
  state,
  draft,
  size = 12,
  className,
}: {
  state?: string
  draft?: boolean
  size?: number
  className?: string
}) {
  const uiText = useInterfaceText()

  const Icon =
    state === 'merged'
      ? GitMerge
      : state === 'closed'
        ? GitPullRequestClosed
        : draft
          ? GitPullRequestDraft
          : GitPullRequest
  return (
    <Icon
      size={size}
      className={cn('shrink-0', pullRequestIconTone(state, draft), className)}
      aria-label={
        draft && state === 'open'
          ? uiText('Draft pull request')
          : `${state ?? 'Linked'} pull request`
      }
    />
  )
}
