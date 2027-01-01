import { pullRowSignals, pullStackLabel } from '@dovo/protocol'
import { useApplicationState } from '@dovo/studio-core/state'
import type { PullSummary } from '@dovo/studio-core'
import {
  Button,
  ContextMenu,
  DropdownMenu,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@dovo/studio-ui'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { pullState, pullNextStep, formatDateTime } from '@dovo/studio-core'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import {
  GitPullRequest,
  GitPullRequestDraft,
  GitPullRequestClosed,
  GitMerge,
  Layers,
  MessageSquare,
  MoreHorizontal,
} from 'lucide-react'
import { Signal } from '../detail/status'
import { AuthorAvatar } from '../author-avatar'
export function PullRow({
  pull,
  repository,
  selected,
  onSelect,
  compact = false,
  onClick,
  onAddToThread,
  onFilterAuthor,
  showReviewActionColumn = false,
  onReviewChanges,
  onFailedChecks,
  onOpenAgentReview,
  onIntent,
  selectionCount = 1,
}: {
  pull: PullSummary
  compact?: boolean
  repository: string
  selected: boolean
  onSelect: () => void
  onClick?: (event: React.MouseEvent<HTMLButtonElement>) => void
  onAddToThread?: () => void
  onFilterAuthor?: (author: string) => void
  showReviewActionColumn?: boolean
  onReviewChanges?: () => void
  onFailedChecks?: () => void
  onOpenAgentReview?: (intent: 'open' | 'configure' | 'run') => void
  /** True while the pointer or focus rests on the row; false when both leave it. */
  onIntent?: (resting: boolean) => void
  selectionCount?: number
}) {
  const uiText = useInterfaceText()
  const [error, setError] = useApplicationState('')
  const signals = pullRowSignals(pull)
  const copy = async (text: string) => {
    setError('')
    try {
      await copyTextToClipboard(text)
    } catch {
      setError('Could not copy to clipboard. Try again or open the PR in your browser.')
    }
  }
  const menuItem =
    'cursor-default rounded-sm px-2 py-1.5 text-xs outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground'
  const menu = (Menu: typeof ContextMenu | typeof DropdownMenu) => (
    <>
      <Menu.Label className="px-2 py-1.5 text-micro text-muted-foreground">
        {repository} · #{pull.number}
      </Menu.Label>
      <Menu.Item className={menuItem} onSelect={onSelect}>
        Open PR details
      </Menu.Item>
      {onFailedChecks && (
        <Menu.Item className={menuItem} onSelect={onFailedChecks}>
          {uiText('View failed checks')}
        </Menu.Item>
      )}
      {onReviewChanges && (
        <Menu.Item className={menuItem} onSelect={onReviewChanges}>
          {uiText('Review changes')}
        </Menu.Item>
      )}
      {onOpenAgentReview && (
        <>
          <Menu.Item className={menuItem} onSelect={() => onOpenAgentReview('open')}>
            Open agent review
          </Menu.Item>
          <Menu.Item className={menuItem} onSelect={() => onOpenAgentReview('configure')}>
            {uiText('Configure this run')}
          </Menu.Item>
          <Menu.Item className={menuItem} onSelect={() => onOpenAgentReview('run')}>
            {uiText('Run agent review')}
          </Menu.Item>
        </>
      )}
      {onAddToThread && (
        <Menu.Item className={menuItem} onSelect={onAddToThread}>
          Add to thread{selectionCount > 1 ? ` (${selectionCount} PRs)` : ''}
        </Menu.Item>
      )}
      {onFilterAuthor && pull.author && (
        <Menu.Item className={menuItem} onSelect={() => onFilterAuthor(pull.author)}>
          Filter by author @{pull.author}
        </Menu.Item>
      )}
      <Menu.Item className={menuItem} asChild>
        <a data-dovo-external="true" href={pull.url} target="_blank" rel="noreferrer">
          Open in browser
        </a>
      </Menu.Item>
      <Menu.Separator className="my-1 h-px bg-border" />
      <Menu.Item className={menuItem} onSelect={() => void copy(pull.url)}>
        Copy PR link
      </Menu.Item>
      <Menu.Item className={menuItem} onSelect={() => void copy(`#${pull.number}`)}>
        Copy PR number
      </Menu.Item>
      <Menu.Item className={menuItem} onSelect={() => void copy(pull.title)}>
        Copy title
      </Menu.Item>
    </>
  )
  const Icon =
    pull.state === 'merged'
      ? GitMerge
      : pull.state === 'closed'
        ? GitPullRequestClosed
        : pull.draft
          ? GitPullRequestDraft
          : GitPullRequest
  const stateColor =
    pull.state === 'merged'
      ? 'text-status-done'
      : pull.state === 'closed'
        ? 'text-status-error'
        : pull.draft
          ? 'text-muted-foreground'
          : 'text-status-success'
  return (
    <div className="@container/pr-row relative">
      <div
        className={`group flex min-w-0 items-center motion-safe:transition-colors ${
          compact
            ? `rounded-[var(--radius-control)] ${selected ? 'studio-nav-selected forced-colors:outline forced-colors:outline-1' : 'hover:bg-control-hover'}`
            : selected
              ? 'studio-nav-selected forced-colors:outline forced-colors:outline-1'
              : 'hover:bg-control-hover'
        }`}
      >
        <ContextMenu.Root>
          <ContextMenu.Trigger asChild>
            <button
              type="button"
              onKeyDown={(event) => {
                if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
                  event.preventDefault()
                  const rect = event.currentTarget.getBoundingClientRect()
                  event.currentTarget.dispatchEvent(
                    new MouseEvent('contextmenu', {
                      bubbles: true,
                      clientX: rect.left + 16,
                      clientY: rect.top + 16,
                    }),
                  )
                }
              }}
              aria-current={selected ? 'true' : undefined}
              onClick={onClick ?? onSelect}
              // A touch tap opens at once; only a resting mouse or pen pointer shows intent.
              onPointerEnter={(event) => {
                if (event.pointerType !== 'touch') onIntent?.(true)
              }}
              onPointerLeave={(event) => {
                if (event.currentTarget !== document.activeElement) onIntent?.(false)
              }}
              onFocus={() => onIntent?.(true)}
              onBlur={(event) => {
                if (!event.currentTarget.matches(':hover')) onIntent?.(false)
              }}
              className={`studio-collection-row studio-pr-row-trigger min-w-0 flex-1 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary ${compact ? 'px-2.5 py-2' : 'rounded-none px-2.5 py-2'}`}
            >
              <div className="studio-collection-body grid gap-x-6 gap-y-1 @[54rem]/pr-row:grid-cols-[minmax(0,1fr)_14rem]">
                <div className="min-w-0" data-pull-context>
                  <div className="studio-collection-meta">
                    <span className={`studio-collection-status ${stateColor}`}>
                      <Icon aria-hidden className="size-3.5" />
                      {pullState(pull).label}
                    </span>
                    <span className="shrink-0 font-mono tabular-nums">#{pull.number}</span>
                    <span className="min-w-0 flex-1 truncate">{repository}</span>
                  </div>
                  <p className="studio-collection-title line-clamp-2">{pull.title}</p>
                  <div className="studio-collection-context">
                    <span className="inline-flex min-w-0 max-w-full flex-[1_1_13rem] items-center gap-3">
                      {onFilterAuthor && pull.author ? (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span
                              role="button"
                              tabIndex={0}
                              aria-label={`Filter pull requests by ${pull.author}`}
                              className="inline-flex min-w-0 max-w-32 shrink-0 cursor-pointer items-center gap-1.5 rounded px-0.5 hover:bg-accent/60 hover:text-ink-primary hover:underline"
                              onClick={(event) => {
                                event.stopPropagation()
                                event.preventDefault()
                                onFilterAuthor(pull.author)
                              }}
                              onKeyDown={(event) => {
                                if (event.key === 'Enter' || event.key === ' ') {
                                  event.stopPropagation()
                                  event.preventDefault()
                                  onFilterAuthor(pull.author)
                                }
                              }}
                            >
                              <AuthorAvatar author={pull.author} url={pull.authorAvatarUrl} />
                              <span className="truncate">{pull.author}</span>
                            </span>
                          </TooltipTrigger>
                          <TooltipContent>{`Filter by author:@${pull.author}`}</TooltipContent>
                        </Tooltip>
                      ) : (
                        <span className="inline-flex min-w-0 max-w-32 shrink-0 items-center gap-1.5">
                          <AuthorAvatar author={pull.author} url={pull.authorAvatarUrl} />
                          <span className="truncate">{pull.author}</span>
                        </span>
                      )}
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <span className="inline-flex min-w-0 flex-1 items-center gap-1 font-mono">
                            <span data-pull-branch-head className="min-w-0 truncate">
                              {pull.head}
                            </span>
                            <span className="shrink-0">→</span>
                            <span data-pull-branch-base className="max-w-[35%] shrink-0 truncate">
                              {pull.base}
                            </span>
                          </span>
                        </TooltipTrigger>
                        <TooltipContent>{`${pull.head} → ${pull.base}`}</TooltipContent>
                      </Tooltip>
                    </span>
                    {pull.stack && (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <span className="inline-flex min-w-0 flex-wrap items-center gap-1 text-micro text-ink-tertiary [overflow-wrap:anywhere]">
                            <Layers className="size-3 text-ink-tertiary" aria-hidden />
                            <span className="text-ink-secondary">
                              {pullStackLabel(pull.stack)}
                              {pull.stack.nativeNumber
                                ? ` · Stack #${pull.stack.nativeNumber}`
                                : pull.stack.rootNumber
                                  ? ` · #${pull.stack.rootNumber}`
                                  : ''}
                            </span>
                            <span className="font-mono">
                              {pull.stack.parentNumber
                                ? `#${pull.stack.parentNumber} → #${pull.number}`
                                : pull.stack.position === 1
                                  ? 'Base PR'
                                  : pull.stack.baseRef
                                    ? `onto ${pull.stack.baseRef}`
                                    : ''}
                            </span>
                          </span>
                        </TooltipTrigger>
                        <TooltipContent>
                          {pull.stack.nativeId
                            ? 'Native GitHub stack'
                            : pull.stack.complete
                              ? 'Stack inferred from branch dependencies'
                              : 'Partial stack inferred from this page; open details for the full stack'}
                        </TooltipContent>
                      </Tooltip>
                    )}
                    <span className="inline-flex items-center gap-2 font-mono tabular-nums">
                      {pull.additions != null && (
                        <span aria-label={`${pull.additions} lines added`}>
                          +{pull.additions.toLocaleString()}
                        </span>
                      )}
                      {pull.deletions != null && (
                        <span aria-label={`${pull.deletions} lines deleted`}>
                          −{pull.deletions.toLocaleString()}
                        </span>
                      )}
                      {pull.commentCount != null && (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span
                              className="inline-flex items-center gap-1 text-muted-foreground"
                              aria-label={`${pull.commentCount} ${pull.commentCount === 1 ? 'comment' : 'comments'}`}
                            >
                              <MessageSquare className="size-3" aria-hidden />
                              {pull.commentCount.toLocaleString()}
                            </span>
                          </TooltipTrigger>
                          <TooltipContent>
                            {`${pull.commentCount} ${pull.commentCount === 1 ? 'comment' : 'comments'}`}
                          </TooltipContent>
                        </Tooltip>
                      )}
                    </span>
                    {!compact && !!pull.labels.length && (
                      <span
                        className="inline-flex min-w-0 items-center gap-1.5 text-micro text-ink-tertiary"
                        aria-label="Labels"
                      >
                        {pull.labels.slice(0, 2).map((label) => (
                          <span key={label} className="max-w-28 truncate text-ink-tertiary">
                            {label}
                          </span>
                        ))}
                        {pull.labels.length > 2 && (
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <span className="text-micro text-muted-foreground">
                                +{pull.labels.length - 2}
                              </span>
                            </TooltipTrigger>
                            <TooltipContent>{pull.labels.slice(2).join(', ')}</TooltipContent>
                          </Tooltip>
                        )}
                      </span>
                    )}
                  </div>
                </div>
                {signals.length > 0 && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <div
                        className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs @[54rem]/pr-row:flex-col @[54rem]/pr-row:items-start @[54rem]/pr-row:gap-y-0.5"
                        role="group"
                        aria-label="PR readiness"
                      >
                        {signals.map((signal) => (
                          <Signal
                            key={signal.label}
                            signal={{
                              ...signal,
                              label: signal.label.replace(/^CI status:/, 'Repository CI:'),
                            }}
                            subtle={signal.tone !== 'accent'}
                          />
                        ))}
                      </div>
                    </TooltipTrigger>
                    <TooltipContent>{pull.statusError || pullNextStep(pull).label}</TooltipContent>
                  </Tooltip>
                )}
              </div>
              <Tooltip>
                <TooltipTrigger asChild>
                  <time className="studio-collection-date" dateTime={pull.updatedAt}>
                    {formatDateTime(pull.updatedAt, { dateStyle: 'medium' })}
                  </time>
                </TooltipTrigger>
                <TooltipContent>{formatDateTime(pull.updatedAt)}</TooltipContent>
              </Tooltip>
            </button>
          </ContextMenu.Trigger>
          <ContextMenu.Content
            className="studio-menu-surface studio-row-menu z-50 max-h-[var(--available-height)] min-w-48 overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-1"
            collisionPadding={8}
          >
            {menu(ContextMenu)}
          </ContextMenu.Content>
        </ContextMenu.Root>
        {showReviewActionColumn && !compact && (
          <div className="mr-1.5 hidden w-36 shrink-0 justify-end @2xl/pr-row:flex">
            {(onReviewChanges || onFailedChecks) && selectionCount === 1 && (
              <Button
                size="sm"
                variant="outline"
                className="h-7 max-w-full rounded-[var(--radius-control)] border-border-default bg-surface-l2/80 px-2.5 text-xs font-medium hover:bg-control-hover"
                onClick={onReviewChanges ?? onFailedChecks}
              >
                <span className="truncate">
                  {onReviewChanges ? uiText('Review changes') : uiText('View failed checks')}
                </span>
              </Button>
            )}
          </div>
        )}
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <button
              type="button"
              aria-label={`Actions for PR #${pull.number}`}
              className="mr-2.5 inline-flex size-7 shrink-0 items-center justify-center rounded-[var(--radius-sm)] text-ink-tertiary opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-primary hover:bg-control-hover hover:text-ink-primary [@media(pointer:coarse)]:opacity-100"
            >
              <MoreHorizontal aria-hidden className="size-3.5" />
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Content
            align="end"
            sideOffset={4}
            collisionPadding={8}
            className="studio-menu-surface studio-row-menu z-50 max-h-[var(--available-height)] min-w-48 overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-1"
          >
            {menu(DropdownMenu)}
          </DropdownMenu.Content>
        </DropdownMenu.Root>
      </div>
      {error && (
        <p role="alert" className="mt-1 text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
