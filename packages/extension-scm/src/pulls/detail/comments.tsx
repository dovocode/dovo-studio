import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useLayoutEffect, useState, useSyncExternalStore } from 'react'
import { orderedDiscussionGroups, type PullCommentOrder } from './comment-order'
import { githubMarkdown } from './github-markdown'
import { PullPatch } from './patch'
import type { PullComment } from '@dovo/studio-core'
import { MessageResponse } from '@dovo/studio-ui'
import { ReviewBadge } from './review-badge'
import { PullCommentActions, type PullActionContext } from '../list/actions'
import { forgeLabels, formatDateTime } from '@dovo/studio-core'
import { createPullStateCache } from '../retained-state'

const resolvedDiscussions = createPullStateCache<boolean>(200)
const readHash = () => window.location.hash
function subscribeToHash(listener: () => void) {
  window.addEventListener('hashchange', listener)
  return () => window.removeEventListener('hashchange', listener)
}

export function PullComments({
  discussionScope,
  comments,
  fileBaseURL,
  actionContext,
  expanded = false,
  fragment,
  order = 'oldest',
  anchorInline = true,
}: {
  discussionScope: string
  expanded?: boolean
  fragment?: string
  order?: PullCommentOrder
  /** Only one list on the page may own the link targets of inline comments. */
  anchorInline?: boolean
  comments: PullComment[]
  fileBaseURL?: string
  actionContext?: PullActionContext
}) {
  if (!expanded && comments.length)
    return (
      <div className="min-w-0 space-y-4">
        {orderedDiscussionGroups(comments, order).map((group) =>
          group.resolved ? (
            <ResolvedDiscussion
              key={group.key}
              discussionScope={discussionScope}
              discussionKey={JSON.stringify([discussionScope, group.key])}
              comments={group.comments}
              fileBaseURL={fileBaseURL}
              actionContext={actionContext}
              fragment={fragment}
              anchorInline={anchorInline}
            />
          ) : (
            <PullComments
              key={group.key}
              discussionScope={discussionScope}
              expanded
              comments={group.comments}
              fileBaseURL={fileBaseURL}
              actionContext={actionContext}
              anchorInline={anchorInline}
            />
          ),
        )}
      </div>
    )
  const anchored = (comment: PullComment) => anchorInline || comment.kind !== 'inline'
  return (
    <div className="min-w-0 space-y-4">
      {!comments.length && <p className="text-xs text-muted-foreground">No comments or reviews.</p>}
      {comments.map((comment) => (
        <article
          key={comment.id}
          id={anchored(comment) ? comment.id : undefined}
          data-comment-fragment={
            anchored(comment) && comment.url.includes('#')
              ? `#${comment.url.split('#')[1]}`
              : undefined
          }
          data-comment-kind={comment.kind}
          aria-label={`${comment.author} ${comment.kind}`}
          className={`min-w-0 overflow-hidden rounded-[var(--radius-card)] border bg-surface-l3 ${comment.kind === 'review' && comment.state === 'APPROVED' ? 'border-status-success/25' : comment.kind === 'review' && comment.state === 'CHANGES_REQUESTED' ? 'border-status-error/30' : 'border-border-hairline'}`}
        >
          <header className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 border-b border-border-hairline bg-surface-l2/60 px-4 py-2.5 text-xs">
            <strong className="min-w-0 break-words font-medium text-ink-primary">
              {comment.author}
            </strong>
            <ReviewBadge comment={comment} />
            {comment.resolved !== undefined && (
              <span className="text-ink-tertiary">
                {comment.resolved ? 'Resolved' : 'Unresolved'}
              </span>
            )}
            {comment.outdated && <span className="text-ink-tertiary">Outdated</span>}
            <a
              data-dovo-external="true"
              href={comment.url}
              target="_blank"
              rel="noreferrer"
              aria-label={`View ${comment.author}'s ${comment.kind} on ${forgeLabels[actionContext?.detail.pull.provider ?? 'github']}`}
              className="ml-auto shrink-0 text-micro text-ink-tertiary underline-offset-4 hover:text-ink-primary hover:underline"
            >
              {comment.date ? (
                <time dateTime={comment.date}>{formatDateTime(comment.date)}</time>
              ) : (
                'View original'
              )}
            </a>
          </header>
          {(comment.body || comment.path || comment.diff || comment.replyTo) && (
            <div className="min-w-0 space-y-3 px-4 py-3.5 text-sm leading-relaxed">
              {comment.path && (
                <p className="break-all rounded-[var(--radius-sm)] border border-border-hairline bg-surface-l2 px-2.5 py-1.5 font-mono text-xs text-ink-secondary">
                  {comment.path}
                  {comment.line ? `:${comment.line}` : ''}
                </p>
              )}
              {comment.replyTo && anchored(comment) && (
                <a
                  className="block text-xs text-muted-foreground underline underline-offset-4"
                  href={`#${comment.replyTo}`}
                >
                  Reply to earlier inline comment
                </a>
              )}
              {comment.body && (
                <MessageResponse baseURL={comment.url} fileBaseURL={fileBaseURL}>
                  {actionContext
                    ? githubMarkdown(comment.body, actionContext.detail.pull)
                    : comment.body}
                </MessageResponse>
              )}
              {comment.diff && <DiffContext path={comment.path} patch={comment.diff} />}
            </div>
          )}
          {actionContext && <PullCommentActions {...actionContext} comment={comment} />}
        </article>
      ))}
    </div>
  )
}

function DiffContext({ path, patch }: { path?: string; patch: string }) {
  const [open, setOpen] = useState(false)
  return (
    <details className="text-xs" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer py-1 text-muted-foreground">Diff context</summary>
      {open && (
        <PullPatch
          reviewContext
          file={{
            path: path ?? 'Review context',
            status: 'modified',
            patch,
            additions: 0,
            deletions: 0,
          }}
          split={false}
        />
      )}
    </details>
  )
}

function ResolvedDiscussion(props: Parameters<typeof PullComments>[0] & { discussionKey: string }) {
  const uiText = useInterfaceText()

  const { discussionKey } = props
  const hash = useSyncExternalStore(subscribeToHash, readHash, () => '')
  const fragment = props.fragment || hash
  const targeted =
    !!fragment &&
    props.comments.some(
      (comment) =>
        fragment === `#${comment.id}` ||
        (comment.url.includes('#') && fragment === comment.url.slice(comment.url.indexOf('#'))),
    )
  const open = useSyncExternalStore(
    resolvedDiscussions.subscribe,
    () => resolvedDiscussions.read(discussionKey) ?? false,
    () => false,
  )
  useLayoutEffect(() => {
    if (targeted) resolvedDiscussions.write(discussionKey, true)
  }, [discussionKey, fragment, targeted])
  const authors = [...new Set(props.comments.map((comment) => comment.author))]
  return (
    <details
      open={open}
      onToggle={(event) => {
        if (event.currentTarget.open !== open)
          resolvedDiscussions.write(discussionKey, event.currentTarget.open)
      }}
      className="rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2/50"
      aria-label="Resolved discussion"
    >
      <summary className="flex cursor-pointer items-center gap-2 px-3.5 py-2.5 text-xs text-ink-secondary hover:text-ink-primary">
        <span className="flex -space-x-1" aria-label={authors.join(', ')}>
          {authors.slice(0, 5).map((author) => (
            <span
              key={author}
              title={author}
              className="flex size-6 items-center justify-center rounded-full border bg-secondary text-micro font-medium text-foreground"
            >
              {author.slice(0, 2).toUpperCase()}
            </span>
          ))}
        </span>
        <span className="min-w-0 flex-1 truncate">
          Resolved · {props.comments[0]?.path ?? 'Discussion'} · {props.comments.length}{' '}
          {props.comments.length === 1 ? 'comment' : 'comments'}
        </span>
        <span>{open ? uiText('Hide') : uiText('Show')}</span>
      </summary>
      {open && (
        <div className="p-2">
          <PullComments {...props} expanded />
        </div>
      )}
    </details>
  )
}
