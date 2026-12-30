import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { PipelineSectionStatus } from './pipeline-section-status'
import type { useIssueDiscussion } from './use-issue-discussion'
import {
  ChevronRight,
  CircleCheck,
  CircleDot,
  ExternalLink,
  Loader2,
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
import { resolveIssueStatusTone, type IssueStatusTone } from './issue-badges'

const statusText: Record<IssueStatusTone, string> = {
  done: 'text-status-done',
  progress: 'text-status-info',
  open: 'text-status-success',
  canceled: 'text-ink-tertiary',
  todo: 'text-ink-secondary',
}
const markdown =
  'min-w-0 overflow-x-auto text-sm leading-6 text-ink-primary [&_h1]:mb-1.5 [&_h1]:mt-3 [&_h1]:text-base [&_h1]:font-semibold [&_h2]:mb-1.5 [&_h2]:mt-3 [&_h2]:text-sm [&_h2]:font-semibold [&_h3]:mb-1 [&_h3]:mt-2.5 [&_h3]:text-sm [&_h3]:font-semibold [&_h4]:text-xs [&_h4]:font-semibold [&_.studio-markdown>*:first-child]:mt-0'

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
  const StatusIcon = tone === 'done' ? CircleCheck : CircleDot
  const updated = formatDate(issue.updatedAt) || (busy ? uiText('Checking…') : '')
  const facts = [
    { name: 'Assigned to', value: (issue.assigneeNames ?? issue.assignees).join(', ') },
    { name: 'Reported by', value: issue.author },
    { name: 'Updated', value: updated },
    { name: 'Labels', value: issue.labels.join(', ') },
  ].filter((fact) => fact.name === 'Assigned to' || fact.value)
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
      className="@container/issue-detail mx-auto max-w-4xl space-y-5"
      aria-label="Issue details"
    >
      <header className="space-y-1.5">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-ink-secondary">
          <span className={`inline-flex items-center gap-1.5 font-medium ${statusText[tone]}`}>
            <StatusIcon aria-hidden="true" className="size-3.5 shrink-0" />
            {issue.state}
          </span>
          <span className="font-mono text-ink-primary">{issueLabel(issue.id)}</span>
          {issue.type && <span>{issue.type}</span>}
          {issue.priority && <span>{issue.priority}</span>}
          <a
            href={issue.url}
            target="_blank"
            rel="noreferrer"
            className="ml-auto inline-flex shrink-0 items-center gap-1 transition-colors hover:text-ink-primary"
          >
            Open on {provider ? (provider === 'jira' ? 'Jira' : forgeLabels[provider]) : 'server'}{' '}
            <ExternalLink aria-hidden="true" className="size-3" />
          </a>
        </div>
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1.5">
          <h2 className="min-w-0 flex-1 basis-64 break-words text-base font-semibold leading-snug tracking-tight text-ink-primary @lg/issue-detail:text-lg">
            {issue.title}
          </h2>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              size="sm"
              variant="outline"
              className="h-7 gap-1.5 px-2.5 text-xs"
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
                className="h-7 px-2 text-xs text-ink-secondary hover:text-ink-primary"
                disabled={!connected || busy || stale || !actionsReady}
                onClick={onEdit}
              >
                Edit details
              </Button>
            )}
          </div>
        </div>
        <dl className="flex min-w-0 flex-wrap gap-x-4 gap-y-1 text-xs">
          {facts.map((fact) => (
            <div key={fact.name} className="flex min-w-0 gap-1.5">
              <dt className="shrink-0 text-ink-tertiary">{fact.name}</dt>
              <dd className="min-w-0 break-words tabular-nums text-ink-secondary">
                {fact.value || 'Unassigned'}
              </dd>
            </div>
          ))}
        </dl>
        {!preview && (
          <div className="space-y-2.5 pt-1.5">
            {taskLinks}
            <AutomationSubjectRuns subject={{ kind: 'url', url: issue.url }} />
          </div>
        )}
      </header>
      {notice && provider !== 'jira' && (
        <p role="status" className="text-xs text-ink-secondary">
          {notice}
        </p>
      )}
      <section
        aria-label="Issue description"
        className="min-w-0 border-t border-border-hairline pt-3"
      >
        <h3 className="mb-1.5 text-xs font-medium text-ink-tertiary">{uiText('Description')}</h3>
        <div className={markdown}>
          {issue.preview || issue.body ? (
            <MessageResponse baseURL={issue.url}>{issue.preview ?? issue.body}</MessageResponse>
          ) : (
            <p className="text-xs italic text-ink-tertiary">No description provided.</p>
          )}
        </div>
        {issue.bodyNotice && (
          <p role="status" className="mt-2 text-micro text-ink-tertiary">
            {issue.bodyNotice}
          </p>
        )}
      </section>
      <section aria-label="Discussion">
        <div className="flex min-h-8 items-center justify-between gap-3 border-b border-border-hairline pb-1.5">
          <h3 className="flex items-center gap-1.5 text-xs font-medium text-ink-tertiary">
            Discussion
            {(!discussionState || discussionState.ready || comments.length > 0) && (
              <span className="tabular-nums">
                {comments.length}
                {next ? '+' : ''}
              </span>
            )}
          </h3>
          <Button
            size="sm"
            variant="outline"
            className="h-7 gap-1.5 px-2.5 text-xs"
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
            <div className="flex items-center gap-2 py-3 text-xs text-ink-secondary">
              <Loader2 aria-hidden="true" className="size-3.5 animate-spin text-ink-tertiary" />
              <span>Loading comments…</span>
            </div>
          )}
        {discussionNotice && (
          <p role="status" className="pt-3 text-xs text-ink-secondary">
            {discussionNotice}
          </p>
        )}
        {!comments.length &&
          (!discussionState || (discussionState.ready && !discussionState.error)) && (
            <p className="py-3 text-xs text-ink-secondary">
              No comments yet. Add context or start a linked thread.
            </p>
          )}
        {comments.length > 0 && (
          <div className="divide-y divide-border-hairline">
            {comments.map((comment) => (
              <section key={comment.id} className="min-w-0 py-3">
                <header className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
                  <strong className="font-medium text-ink-primary">{comment.author}</strong>
                  <span className="text-micro tabular-nums text-ink-tertiary">
                    {formatDate(comment.createdAt)}
                  </span>
                </header>
                <div className={`mt-1 ${markdown}`}>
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
        <details className="group border-t border-border-hairline text-xs">
          <summary className="flex cursor-pointer list-none items-center gap-2 py-2.5 font-medium text-ink-secondary transition-colors hover:text-ink-primary [&::-webkit-details-marker]:hidden">
            <ChevronRight
              aria-hidden="true"
              className="size-3.5 shrink-0 text-ink-tertiary transition-transform group-open:rotate-90"
            />
            Dovo project and linked threads
          </summary>
          <div className="pb-3 pl-5.5">{taskLinks}</div>
        </details>
      )}
    </article>
  )
}
