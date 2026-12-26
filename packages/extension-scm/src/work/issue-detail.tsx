import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { PipelineSectionStatus } from './pipeline-section-status'
import type { useIssueDiscussion } from './use-issue-discussion'
import {
  ChevronRight,
  CircleCheck,
  CircleDot,
  ExternalLink,
  Loader2,
  MessageSquare,
  MessageSquarePlus,
  Pencil,
} from 'lucide-react'
import {
  issueLabel,
  forgeLabels,
  type ForgeIssueDetail,
  type ForgeWorkOptions,
} from '@dovo/studio-core'
import { Button, MessageResponse } from '@dovo/studio-ui'
import { AutomationSubjectRuns } from '@dovo/studio-ui/automation-subject-runs'
import { WorkTaskLinks } from './work-task-links'
import { formatDate } from './format-date'
import {
  issuePriorityPillClass,
  issueStatusPillClass,
  issueTypePillClass,
  resolveIssueStatusTone,
} from './issue-badges'

export function IssueDetail({
  detail,
  provider,
  repositoryId,
  jiraSourceId,
  connected,
  readConnected = connected,
  busy,
  stale,
  notice,
  discussionState,
  actionsReady = true,
  onEdit,
  onTransition,
  onComment,
  onMore,
  preview = false,
}: {
  detail: ForgeIssueDetail
  provider?: ForgeWorkOptions['provider']
  repositoryId?: string
  jiraSourceId?: string
  connected: boolean
  readConnected?: boolean
  busy: boolean
  stale: boolean
  notice?: string
  discussionState?: ReturnType<typeof useIssueDiscussion>
  actionsReady?: boolean
  onEdit: () => void
  onTransition: () => void
  onComment: () => void
  onMore: () => void
  preview?: boolean
}) {
  const uiText = useInterfaceText()

  const { issue, comments, next, discussionNotice } = detail
  const tone = resolveIssueStatusTone(issue.state, issue.statusCategory)
  const assignees = (issue.assigneeNames ?? issue.assignees).join(', ') || 'Unassigned'
  const taskLinks = (
    <WorkTaskLinks
      key={JSON.stringify([jiraSourceId, repositoryId, issue.url])}
      repositoryId={repositoryId}
      jiraSourceId={jiraSourceId}
      source={issue}
      disabled={busy || stale}
    />
  )
  return (
    <article
      className="@container/issue-detail mx-auto max-w-4xl space-y-4"
      aria-label="Issue details"
    >
      <header className="overflow-hidden rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3">
        <div className="space-y-3.5 p-4 @lg/issue-detail:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-secondary">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${issueStatusPillClass(tone)}`}
              >
                {tone === 'done' ? (
                  <CircleCheck aria-hidden="true" className="size-3.5 shrink-0" />
                ) : (
                  <CircleDot aria-hidden="true" className="size-3.5 shrink-0" />
                )}
                {issue.state}
              </span>
              <span className="rounded border border-border-hairline bg-surface-l2 px-1.5 py-0.5 font-mono text-micro font-medium text-ink-primary">
                {issueLabel(issue.id)}
              </span>
              {issue.type && (
                <span
                  className={`inline-flex items-center rounded border px-1.5 py-0.5 text-micro font-medium leading-none ${issueTypePillClass(issue.type)}`}
                >
                  {issue.type}
                </span>
              )}
              {issue.priority && (
                <span
                  className={`inline-flex items-center rounded border px-1.5 py-0.5 text-micro font-medium leading-none ${issuePriorityPillClass(issue.priority)}`}
                >
                  {issue.priority}
                </span>
              )}
            </div>
            <a
              href={issue.url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-[var(--radius-control)] border border-border-hairline bg-surface-l2 px-2.5 py-1 text-xs font-medium text-ink-secondary transition-colors hover:border-border-default hover:bg-control-hover hover:text-ink-primary"
            >
              Open on {provider ? (provider === 'jira' ? 'Jira' : forgeLabels[provider]) : 'server'}{' '}
              <ExternalLink aria-hidden="true" className="size-3" />
            </a>
          </div>
          <h2 className="break-words text-base font-semibold leading-snug tracking-tight text-ink-primary @lg/issue-detail:text-xl">
            {issue.title}
          </h2>
          {!!issue.labels.length && (
            <div className="flex flex-wrap items-center gap-1.5" aria-label="Labels">
              {issue.labels.map((label) => (
                <span
                  key={label}
                  className="max-w-full break-words rounded-full border border-border-hairline bg-surface-l2 px-2.5 py-0.5 text-micro text-ink-secondary"
                >
                  {label}
                </span>
              ))}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            <Button
              size="sm"
              variant="outline"
              className="h-8 gap-1.5 text-xs"
              disabled={!connected || busy || stale || !actionsReady}
              onClick={provider === 'jira' ? onTransition : onEdit}
            >
              <Pencil aria-hidden="true" className="size-3.5" />
              {provider === 'jira' ? 'Change status' : 'Edit issue'}
            </Button>
            {provider === 'jira' && (
              <Button
                size="sm"
                variant="ghost"
                className="h-8 text-xs"
                disabled={!connected || busy || stale || !actionsReady}
                onClick={onEdit}
              >
                Edit details
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              className="h-8 gap-1.5 text-xs"
              disabled={!connected || busy || stale || !actionsReady}
              onClick={onComment}
            >
              <MessageSquarePlus aria-hidden="true" className="size-3.5" />
              Comment
            </Button>
          </div>
        </div>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 border-t border-border-hairline bg-surface-l2/45 px-4 py-3 text-xs @lg/issue-detail:px-5 @xl/issue-detail:grid-cols-4">
          <div className="min-w-0">
            <dt className="text-micro font-medium uppercase tracking-wider text-ink-tertiary">
              Assigned to
            </dt>
            <dd className="mt-0.5 truncate font-medium text-ink-primary" title={assignees}>
              {assignees}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-micro font-medium uppercase tracking-wider text-ink-tertiary">
              Reported by
            </dt>
            <dd
              className="mt-0.5 truncate font-medium text-ink-primary"
              title={issue.author || undefined}
            >
              {issue.author || '—'}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-micro font-medium uppercase tracking-wider text-ink-tertiary">
              Updated
            </dt>
            <dd className="mt-0.5 truncate font-medium tabular-nums text-ink-primary">
              {formatDate(issue.updatedAt) || (busy ? uiText('Checking…') : '—')}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-micro font-medium uppercase tracking-wider text-ink-tertiary">
              Discussion
            </dt>
            <dd className="mt-0.5 truncate font-medium text-ink-primary">
              {discussionState && !discussionState.ready
                ? uiText('Loading…')
                : `${comments.length}${next ? '+' : ''} ${comments.length === 1 && !next ? 'comment' : 'comments'}`}
            </dd>
          </div>
        </dl>
        {!preview && (
          <div className="space-y-2.5 border-t border-border-hairline px-4 py-3 @lg/issue-detail:px-5">
            {taskLinks}
            <AutomationSubjectRuns subject={{ kind: 'url', url: issue.url }} />
          </div>
        )}
      </header>
      {notice && provider !== 'jira' && (
        <p
          role="status"
          className="rounded-[var(--radius-control)] border border-border-hairline bg-surface-l2/70 px-3.5 py-2 text-xs text-ink-secondary"
        >
          {notice}
        </p>
      )}
      <section
        aria-label="Issue description"
        className="min-w-0 overflow-hidden rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3"
      >
        <div className="border-b border-border-hairline bg-surface-l2/50 px-4 py-2">
          <h3 className="text-xs font-semibold text-ink-secondary">{uiText('Description')}</h3>
        </div>
        <div className="min-w-0 overflow-x-auto px-4 py-3.5 text-sm leading-6 text-ink-primary @lg/issue-detail:px-5 @lg/issue-detail:py-4 [&_h1]:mb-1.5 [&_h1]:mt-3 [&_h1]:text-base [&_h1]:font-semibold [&_h2]:mb-1.5 [&_h2]:mt-3 [&_h2]:text-sm [&_h2]:font-semibold [&_h3]:mb-1 [&_h3]:mt-2.5 [&_h3]:text-sm [&_h3]:font-semibold [&_h4]:text-xs [&_h4]:font-semibold [&_.studio-markdown>*:first-child]:mt-0">
          {issue.preview || issue.body ? (
            <MessageResponse baseURL={issue.url}>{issue.preview ?? issue.body}</MessageResponse>
          ) : (
            <p className="text-xs italic text-ink-tertiary">No description provided.</p>
          )}
        </div>
        {issue.bodyNotice && (
          <p
            role="status"
            className="border-t border-border-hairline bg-surface-l2/40 px-4 py-1.5 text-micro text-ink-tertiary @lg/issue-detail:px-5"
          >
            {issue.bodyNotice}
          </p>
        )}
      </section>
      <section className="space-y-3" aria-label="Discussion">
        <div className="flex items-center justify-between gap-3">
          <h3 className="inline-flex items-center gap-2 text-sm font-semibold text-ink-primary">
            <MessageSquare aria-hidden="true" className="size-4 text-ink-tertiary" />
            <span>Discussion</span>
            {comments.length > 0 && (
              <span className="rounded-full bg-surface-l3 px-2 py-0.5 text-xs font-medium tabular-nums text-ink-secondary">
                {comments.length}
                {next ? '+' : ''}
              </span>
            )}
          </h3>
          <Button
            size="sm"
            variant="outline"
            className="h-8 gap-1.5 text-xs"
            disabled={!connected || busy || stale || !actionsReady}
            onClick={onComment}
          >
            <MessageSquarePlus aria-hidden="true" className="size-3.5" />
            Comment
          </Button>
        </div>
        {discussionState && (
          <PipelineSectionStatus
            label="Discussion"
            state={discussionState}
            connected={readConnected}
          />
        )}
        {discussionState &&
          !discussionState.ready &&
          !discussionState.error &&
          !comments.length && (
            <div className="flex items-center gap-2 rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2/40 px-4 py-4 text-xs text-ink-secondary">
              <Loader2 aria-hidden="true" className="size-3.5 animate-spin text-ink-tertiary" />
              <span>Loading comments…</span>
            </div>
          )}
        {discussionNotice && (
          <p
            role="status"
            className="rounded-[var(--radius-control)] border border-border-hairline bg-surface-l2/70 px-3.5 py-2 text-xs text-ink-secondary"
          >
            {discussionNotice}
          </p>
        )}
        {!comments.length &&
          (!discussionState || (discussionState.ready && !discussionState.error)) && (
            <div className="rounded-[var(--radius-card)] border border-dashed border-border-hairline bg-surface-l2/40 px-5 py-5 text-center text-xs text-ink-secondary">
              No comments yet. Add context or start a linked thread.
            </div>
          )}
        {comments.length > 0 && (
          <div className="space-y-3">
            {comments.map((comment) => (
              <section
                key={comment.id}
                className="min-w-0 overflow-hidden rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3"
              >
                <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border-hairline bg-surface-l2/50 px-4 py-2 text-xs">
                  <strong className="font-medium text-ink-primary">{comment.author}</strong>
                  <span className="text-micro tabular-nums text-ink-tertiary">
                    {formatDate(comment.createdAt)}
                  </span>
                </header>
                <div className="min-w-0 overflow-x-auto px-4 py-3 text-sm leading-6 text-ink-primary [&_h1]:mb-1 [&_h1]:mt-2.5 [&_h1]:text-sm [&_h1]:font-semibold [&_h2]:mb-1 [&_h2]:mt-2.5 [&_h2]:text-sm [&_h2]:font-semibold [&_h3]:mb-1 [&_h3]:mt-2 [&_h3]:text-xs [&_h3]:font-semibold [&_.studio-markdown>*:first-child]:mt-0">
                  <MessageResponse baseURL={comment.url ?? issue.url}>
                    {comment.body}
                  </MessageResponse>
                </div>
              </section>
            ))}
          </div>
        )}
        {next && (
          <div className="pt-1">
            <Button
              size="sm"
              variant="outline"
              disabled={(discussionState?.busy ?? busy) || !readConnected}
              onClick={onMore}
            >
              More comments
            </Button>
          </div>
        )}
      </section>
      {preview && (
        <details className="group overflow-hidden rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3 text-xs">
          <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 font-medium text-ink-secondary transition-colors hover:bg-control-hover/60 hover:text-ink-primary [&::-webkit-details-marker]:hidden">
            <ChevronRight
              aria-hidden="true"
              className="size-3.5 shrink-0 text-ink-tertiary transition-transform group-open:rotate-90"
            />
            Dovo project and linked threads
          </summary>
          <div className="border-t border-border-hairline px-4 py-3.5">{taskLinks}</div>
        </details>
      )}
    </article>
  )
}
