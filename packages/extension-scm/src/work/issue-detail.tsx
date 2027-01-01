import { useMemo, useState } from 'react'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { PipelineSectionStatus } from './pipeline-section-status'
import type { useIssueDiscussion } from './use-issue-discussion'
import {
  ArrowDownUp,
  Bot,
  Check,
  ChevronRight,
  CircleCheck,
  CircleDot,
  Copy,
  ExternalLink,
  GitBranch,
  Link2,
  Loader2,
  MessageSquarePlus,
  Pencil,
  Plus,
  Tag,
  UserRound,
  X,
} from 'lucide-react'
import {
  issueLabel,
  forgeLabels,
  type ForgeIssueDetail,
  type ForgeWorkOptions,
} from '@dovo/studio-core'
import { Button, ChoicePicker, Input, MessageResponse, Popover } from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import { AutomationSubjectRuns } from '@dovo/studio-ui/automation-subject-runs'
import { WorkTaskLinks } from './work-task-links'
import { formatDate } from './format-date'
import { resolveIssueStatusTone, type IssueStatusTone } from './issue-badges'
import {
  collectIssueParticipants,
  filterAndSortIssueComments,
  formatIssueBranchName,
  formatIssueMarkdownLink,
  isLikelyBotAuthor,
  toggleAssigneeInDraft,
} from './work-refinements'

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
  options,
  onQuickUpdate,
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
  options?: ForgeWorkOptions
  onQuickUpdate?: (patch: {
    state?: string
    assignees?: string[]
    labels?: string[]
  }) => Promise<void>
  onEdit: () => void
  onTransition: () => void
  onComment: () => void
  onMore: () => void
  preview?: boolean
}) {
  const uiText = useInterfaceText()

  const { issue, comments, next, discussionNotice } = detail
  const [quickBusy, setQuickBusy] = useState(false)
  const [quickError, setQuickError] = useState('')
  const [assigneePopoverOpen, setAssigneePopoverOpen] = useState(false)
  const [assigneeDraft, setAssigneeDraft] = useState('')
  const [labelDraft, setLabelDraft] = useState('')
  const [copiedKind, setCopiedKind] = useState<'id' | 'markdown' | 'branch' | ''>('')
  const [commentQuery, setCommentQuery] = useState('')
  const [commentOrder, setCommentOrder] = useState<'oldest' | 'newest'>('oldest')
  const [hideBotComments, setHideBotComments] = useState(false)
  const participants = useMemo(
    () => collectIssueParticipants(issue, comments),
    [issue.author, issue.assignees, comments],
  )
  const botCommentCount = useMemo(
    () => comments.filter((comment) => isLikelyBotAuthor(comment.author)).length,
    [comments],
  )
  const visibleComments = useMemo(
    () =>
      filterAndSortIssueComments(comments, {
        query: commentQuery,
        order: commentOrder,
        hideBots: hideBotComments,
      }),
    [comments, commentQuery, commentOrder, hideBotComments],
  )
  const copyQuick = (kind: 'id' | 'markdown' | 'branch', value: string) => {
    void copyTextToClipboard(value)
      .then(() => {
        setCopiedKind(kind)
        setTimeout(() => setCopiedKind((current) => (current === kind ? '' : current)), 1500)
      })
      .catch(() => {})
  }
  const canQuickEdit =
    !preview && !!onQuickUpdate && connected && !busy && !stale && actionsReady && !quickBusy
  const runQuickUpdate = async (patch: {
    state?: string
    assignees?: string[]
    labels?: string[]
  }) => {
    if (!onQuickUpdate || quickBusy) return
    setQuickBusy(true)
    setQuickError('')
    try {
      await onQuickUpdate(patch)
    } catch (cause) {
      setQuickError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setQuickBusy(false)
    }
  }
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
          <span className="inline-flex items-center gap-0.5">
            <button
              type="button"
              title={`Copy ${issueLabel(issue.id)}`}
              aria-label={`Copy issue ID ${issueLabel(issue.id)}`}
              onClick={() => copyQuick('id', issueLabel(issue.id))}
              className="inline-flex h-5 items-center gap-1 rounded px-1.5 text-micro text-ink-tertiary transition-colors hover:bg-control-hover hover:text-ink-primary"
            >
              {copiedKind === 'id' ? (
                <Check aria-hidden="true" className="size-3 text-status-success" />
              ) : (
                <Copy aria-hidden="true" className="size-3" />
              )}
              <span>{copiedKind === 'id' ? 'Copied' : 'ID'}</span>
            </button>
            <button
              type="button"
              title="Copy Markdown link"
              aria-label="Copy issue Markdown link"
              onClick={() =>
                copyQuick('markdown', formatIssueMarkdownLink(issue.id, issue.title, issue.url))
              }
              className="inline-flex h-5 items-center gap-1 rounded px-1.5 text-micro text-ink-tertiary transition-colors hover:bg-control-hover hover:text-ink-primary"
            >
              {copiedKind === 'markdown' ? (
                <Check aria-hidden="true" className="size-3 text-status-success" />
              ) : (
                <Link2 aria-hidden="true" className="size-3" />
              )}
              <span>{copiedKind === 'markdown' ? 'Copied' : 'MD'}</span>
            </button>
            <button
              type="button"
              title={`Copy branch name (${formatIssueBranchName(issue.id, issue.title)})`}
              aria-label="Copy suggested git branch name"
              onClick={() => copyQuick('branch', formatIssueBranchName(issue.id, issue.title))}
              className="inline-flex h-5 items-center gap-1 rounded px-1.5 text-micro text-ink-tertiary transition-colors hover:bg-control-hover hover:text-ink-primary"
            >
              {copiedKind === 'branch' ? (
                <Check aria-hidden="true" className="size-3 text-status-success" />
              ) : (
                <GitBranch aria-hidden="true" className="size-3" />
              )}
              <span>{copiedKind === 'branch' ? 'Copied' : 'Branch'}</span>
            </button>
          </span>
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
        {!preview && onQuickUpdate && (
          <div
            aria-label="Quick edit issue metadata"
            className="flex flex-wrap items-center gap-2 pt-1 text-xs"
          >
            {provider !== 'jira' && options && options.issueStates.length > 0 && (
              <ChoicePicker
                aria-label="Quick issue status"
                className="h-7 w-auto text-xs"
                value={issue.state}
                disabled={!canQuickEdit}
                onValueChange={(nextState) => {
                  if (nextState && nextState !== issue.state)
                    void runQuickUpdate({ state: nextState })
                }}
              >
                {!options.issueStates.includes(issue.state) && (
                  <option value={issue.state}>{issue.state}</option>
                )}
                {options.issueStates.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </ChoicePicker>
            )}
            {options?.assignees && (
              <Popover.Root
                open={assigneePopoverOpen}
                onOpenChange={(open) => {
                  setAssigneePopoverOpen(open)
                  if (open) setAssigneeDraft(issue.assignees.join(', '))
                }}
              >
                <Popover.Trigger asChild>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 gap-1.5 px-2 text-xs"
                    disabled={!canQuickEdit}
                  >
                    <UserRound aria-hidden="true" className="size-3" />
                    <span>Edit assignees</span>
                  </Button>
                </Popover.Trigger>
                <Popover.Content align="start" className="w-64 space-y-2 p-2.5">
                  <form
                    className="space-y-2"
                    onSubmit={(event) => {
                      event.preventDefault()
                      const assignees = assigneeDraft
                        .split(',')
                        .map((item) => item.trim())
                        .filter(Boolean)
                      void runQuickUpdate({ assignees }).then(() => setAssigneePopoverOpen(false))
                    }}
                  >
                    <label className="grid gap-1 text-xs">
                      <span className="text-ink-secondary">Assignees (comma-separated)</span>
                      <Input
                        aria-label="Issue assignees"
                        placeholder="user1, user2"
                        value={assigneeDraft}
                        onChange={(event) => setAssigneeDraft(event.target.value)}
                        className="h-7 text-xs"
                      />
                    </label>
                    {participants.length > 0 && (
                      <div className="space-y-1">
                        <span className="text-micro text-ink-tertiary">Participants</span>
                        <div className="flex flex-wrap gap-1">
                          {participants.slice(0, 10).map((person) => {
                            const active = assigneeDraft
                              .split(',')
                              .map((part) => part.trim().toLowerCase())
                              .includes(person.toLowerCase())
                            return (
                              <button
                                key={person}
                                type="button"
                                aria-pressed={active}
                                onClick={() =>
                                  setAssigneeDraft((current) =>
                                    toggleAssigneeInDraft(current, person),
                                  )
                                }
                                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-micro transition-colors ${
                                  active
                                    ? 'border-border-focus/50 bg-surface-selection text-ink-primary'
                                    : 'border-border-hairline bg-surface-l2 text-ink-secondary hover:text-ink-primary'
                                }`}
                              >
                                {person}
                              </button>
                            )
                          })}
                        </div>
                      </div>
                    )}
                    <div className="flex justify-end gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-xs"
                        onClick={() => setAssigneePopoverOpen(false)}
                      >
                        {uiText('Cancel')}
                      </Button>
                      <Button
                        type="submit"
                        size="sm"
                        className="h-7 px-2.5 text-xs"
                        disabled={quickBusy}
                      >
                        {quickBusy ? uiText('Saving…') : uiText('Save')}
                      </Button>
                    </div>
                  </form>
                </Popover.Content>
              </Popover.Root>
            )}
            {options?.labels && (
              <div className="flex flex-wrap items-center gap-1">
                {issue.labels.map((label) => (
                  <span
                    key={label}
                    className="inline-flex items-center gap-1 rounded-full border border-border-hairline bg-surface-l2 px-2 py-0.5 text-micro text-ink-secondary"
                  >
                    <Tag aria-hidden="true" className="size-2.5 text-ink-tertiary" />
                    <span>{label}</span>
                    <button
                      type="button"
                      aria-label={`Remove label ${label}`}
                      disabled={!canQuickEdit}
                      onClick={() =>
                        void runQuickUpdate({
                          labels: issue.labels.filter((item) => item !== label),
                        })
                      }
                      className="rounded-full p-0.5 text-ink-tertiary hover:bg-control-hover hover:text-ink-primary disabled:opacity-40"
                    >
                      <X aria-hidden="true" className="size-2.5" />
                    </button>
                  </span>
                ))}
                <form
                  className="inline-flex items-center gap-1"
                  onSubmit={(event) => {
                    event.preventDefault()
                    const nextLabel = labelDraft.trim()
                    if (!nextLabel || issue.labels.includes(nextLabel)) {
                      setLabelDraft('')
                      return
                    }
                    void runQuickUpdate({ labels: [...issue.labels, nextLabel] }).then(() =>
                      setLabelDraft(''),
                    )
                  }}
                >
                  <Input
                    aria-label="Add issue label"
                    placeholder="+ Add label"
                    value={labelDraft}
                    disabled={!canQuickEdit}
                    onChange={(event) => setLabelDraft(event.target.value)}
                    className="h-6.5 w-28 px-2 text-micro"
                  />
                  {labelDraft.trim() && (
                    <Button
                      type="submit"
                      size="icon"
                      variant="outline"
                      aria-label="Add label"
                      disabled={!canQuickEdit}
                      className="size-6.5"
                    >
                      <Plus aria-hidden="true" className="size-3" />
                    </Button>
                  )}
                </form>
              </div>
            )}
          </div>
        )}
        {quickError && (
          <p role="alert" className="text-xs text-destructive">
            {quickError}
          </p>
        )}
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
          <>
            <div className="flex flex-wrap items-center gap-2 border-b border-border-hairline py-2 text-xs">
              <Input
                aria-label="Filter comments"
                placeholder="Filter comments…"
                value={commentQuery}
                onChange={(event) => setCommentQuery(event.target.value)}
                className="h-7 min-w-36 flex-1 text-xs"
              />
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 gap-1 px-2 text-xs text-ink-secondary hover:text-ink-primary"
                onClick={() =>
                  setCommentOrder((current) => (current === 'oldest' ? 'newest' : 'oldest'))
                }
              >
                <ArrowDownUp aria-hidden="true" className="size-3" />
                {commentOrder === 'oldest' ? 'Oldest first' : 'Newest first'}
              </Button>
              {botCommentCount > 0 && (
                <Button
                  type="button"
                  size="sm"
                  variant={hideBotComments ? 'secondary' : 'ghost'}
                  aria-pressed={hideBotComments}
                  className="h-7 gap-1 px-2 text-xs"
                  onClick={() => setHideBotComments((value) => !value)}
                >
                  <Bot aria-hidden="true" className="size-3" />
                  {hideBotComments
                    ? `Bots hidden (${botCommentCount})`
                    : `Hide bots (${botCommentCount})`}
                </Button>
              )}
            </div>
            {visibleComments.length === 0 ? (
              <div className="flex items-center justify-between gap-2 py-3 text-xs text-ink-secondary">
                <span>No comments match the current filter.</span>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs"
                  onClick={() => {
                    setCommentQuery('')
                    setHideBotComments(false)
                  }}
                >
                  Reset filters
                </Button>
              </div>
            ) : (
              <div className="divide-y divide-border-hairline">
                {visibleComments.map((comment) => (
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
          </>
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
