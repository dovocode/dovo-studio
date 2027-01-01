import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { integrationMutationError } from '../../connections/mutation-error'
import { PullMarkdownEditor } from '../detail/markdown-editor'
import { PullReplyForm, usePullReplyKey } from './reply-form'
import { PullStatusSources, Signal } from '../detail/status'
import { useApplicationState } from '@dovo/studio-core/state'
import { usePullStateKey } from '../retained-state'
import { usePullTextDraft } from '../text-drafts'
import { MoreHorizontal, RefreshCw } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, type ReactNode } from 'react'
import { pullDescriptionTasks, pullMainAction, togglePullDescriptionTask } from '@dovo/protocol'
import {
  forgeLabels,
  pullActionResultSchema,
  type PullAction,
  type PullComment,
  type PullDetail,
  type PullSignal,
  type WorkspaceContextValue,
  readAppPreferences,
} from '@dovo/studio-core'
import { useSelectedWorkspace } from '../../workspace-selector'
import {
  Button,
  Checkbox,
  ChoicePicker,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Disclosure,
  DropdownMenu,
  FormField,
  Input,
  Textarea,
} from '@dovo/studio-ui'
export type PullActionContext = {
  repositoryId: string
  detail: PullDetail
  onDone: () => void
  /** Puts a comment into an agent draft with its author, file, line and permalink. */
  onQuote?: (comment: PullComment) => void
}
type ActionKind = Exclude<PullAction['action'], 'reply'>
type MergeStatus = {
  headSha: string
  signals: PullSignal[]
  providerReadiness: PullSignal
  sources: { name: string; signal: PullSignal }[]
  warnings: string[]
  checks: {
    busy: boolean
    ready: boolean
    error: string
    readConnected: boolean
    refresh: () => void
  }
}
const titles: Record<ActionKind, string> = {
  comment: 'Comment on PR',
  review: 'Submit review',
  resolve: 'Update thread',
  edit: 'Edit pull request',
  reviewers: 'Manage reviewers',
  merge: 'Merge pull request',
  draft: 'Change draft status',
  'auto-merge': 'Change auto-merge',
  'update-branch': 'Update branch',
  close: 'Close pull request',
  reopen: 'Reopen pull request',
}
const selectConnected = (store: WorkspaceContextValue) => store.connected
const selectRequestAndConnected = (store: WorkspaceContextValue) => ({
  request: store.request,
  connected: store.connected,
})
export function PullActions(
  props: PullActionContext & {
    headline: PullSignal
    mergeStatus: MergeStatus
    onStartTask?: () => void
    extraMenuItems?: ReactNode
  },
) {
  const connected = useSelectedWorkspace(selectConnected)
  const [action, setAction] = useApplicationState<ActionKind | null>(null)
  const [notice, setNotice] = useApplicationState('')
  const supported = props.detail.capabilities?.actions ?? []
  const items: ActionKind[] = [
    'comment',
    'review',
    'edit',
    'reviewers',
    'draft',
    'auto-merge',
    'update-branch',
    'merge',
    'close',
    'reopen',
  ]
  const available = items.filter(
    (item) =>
      supported.includes(item) &&
      (item !== 'merge' ||
        (props.detail.pull.state === 'open' &&
          !props.detail.pull.draft &&
          !props.detail.pull.inMergeQueue &&
          !!props.detail.capabilities?.mergeMethods.length)) &&
      (item !== 'close' || props.detail.pull.state === 'open') &&
      (item !== 'reopen' || props.detail.pull.state === 'closed') &&
      (!['draft', 'auto-merge'].includes(item) || props.detail.pull.state === 'open') &&
      (item !== 'auto-merge' ||
        !!props.detail.pull.autoMergeEnabled ||
        (!props.detail.pull.draft && !!props.detail.capabilities?.mergeMethods.length)) &&
      (item !== 'review' || props.detail.pull.state === 'open'),
  )
  const preferred = pullMainAction(props.detail.pull, {
    headline: props.headline,
    failing: props.mergeStatus.signals.some((signal) => signal.tone === 'danger'),
    available,
  })
  const main = available.find((item) => item === preferred)
  const label = (item: ActionKind) =>
    item === 'draft'
      ? props.detail.pull.draft
        ? 'Mark ready for review'
        : 'Convert to draft'
      : item === 'auto-merge'
        ? props.detail.pull.autoMergeEnabled
          ? 'Disable auto-merge'
          : 'Enable auto-merge'
        : titles[item]
  const blocked = (item: ActionKind) =>
    ['merge', 'draft', 'auto-merge', 'update-branch'].includes(item) &&
    (!!props.detail.stale || !!props.detail.refreshError)
  const open = (item: ActionKind) => {
    setNotice('')
    setAction(item)
  }
  if (!available.length && !props.onStartTask && !props.extraMenuItems) return null
  return (
    <>
      {main && (
        <Button size="sm" disabled={!connected || blocked(main)} onClick={() => open(main)}>
          {main === 'review' ? 'Review' : main === 'merge' ? 'Merge' : label(main)}
        </Button>
      )}
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <Button
            size="icon"
            variant="ghost"
            className="size-8"
            aria-label="PR actions"
            disabled={!connected}
          >
            <MoreHorizontal className="size-4" />
          </Button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Content
          align="end"
          sideOffset={6}
          className="studio-menu-surface z-50 max-h-[var(--available-height)] min-w-48 overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-1"
        >
          {available
            .filter((item) => item !== main)
            .map((item) => (
              <DropdownMenu.Item
                key={item}
                onSelect={() => open(item)}
                disabled={blocked(item)}
                className="cursor-default rounded px-3 py-2 text-xs outline-none data-[highlighted]:bg-accent data-[disabled]:opacity-40"
              >
                {label(item)}
              </DropdownMenu.Item>
            ))}
          {props.extraMenuItems}
          {props.onStartTask && (
            <>
              <DropdownMenu.Separator className="my-1 h-px bg-border" />
              <DropdownMenu.Item
                className="cursor-default rounded px-3 py-2 text-xs outline-none data-[highlighted]:bg-accent"
                onSelect={props.onStartTask}
              >
                Start thread from PR
              </DropdownMenu.Item>
            </>
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Root>
      {notice && (
        <span role="status" className="max-w-56 text-xs text-muted-foreground">
          {notice}
        </span>
      )}
      {action && (
        <PullActionDialog
          {...props}
          kind={action}
          onClose={() => setAction(null)}
          onCompleted={(message) => {
            setNotice(message)
            props.onDone()
          }}
        />
      )}
    </>
  )
}
export function PullCommentActions({
  comment,
  onQuote,
  ...context
}: PullActionContext & {
  comment: PullComment
}) {
  const uiText = useInterfaceText()
  const connected = useSelectedWorkspace(selectConnected)
  const [resolving, setResolving] = useApplicationState(false)
  const [replying, setReplying] = useApplicationState(false)
  const [posted, setPosted] = useApplicationState(false)
  const draftKey = usePullReplyKey(context, comment.id)
  const hasDraft = usePullTextDraft('reply', draftKey).text !== ''
  const supported = context.detail.capabilities?.actions ?? []
  const reply =
    supported.includes('reply') &&
    comment.kind !== 'review' &&
    (context.detail.pull.provider !== 'github' || comment.kind === 'inline')
  const resolve =
    supported.includes('resolve') && comment.threadId && comment.canResolve && !comment.replyTo
  if (!reply && !resolve && !onQuote) return null
  if (replying)
    return (
      <PullReplyForm
        {...context}
        comment={comment}
        draftKey={draftKey}
        onClose={(sent) => {
          setReplying(false)
          setPosted(sent)
        }}
      />
    )
  return (
    <div className="flex flex-wrap items-center gap-1 border-t border-border-hairline px-3 py-1.5">
      {reply && (
        <Button
          size="sm"
          variant="ghost"
          disabled={!connected}
          onClick={() => {
            setPosted(false)
            setReplying(true)
          }}
        >
          {uiText(hasDraft ? 'Continue reply' : 'Reply')}
        </Button>
      )}
      {onQuote && (
        <Button size="sm" variant="ghost" onClick={() => onQuote(comment)}>
          {uiText('Add to chat')}
        </Button>
      )}
      {resolve && (
        <Button size="sm" variant="ghost" disabled={!connected} onClick={() => setResolving(true)}>
          {comment.resolved ? 'Reopen thread' : 'Resolve thread'}
        </Button>
      )}
      {posted && (
        <span role="status" className="px-2 text-xs text-ink-tertiary">
          {uiText('Reply posted.')}
        </span>
      )}
      {resolving && (
        <PullActionDialog
          {...context}
          kind="resolve"
          comment={comment}
          onClose={() => setResolving(false)}
          onCompleted={context.onDone}
        />
      )}
    </div>
  )
}
function PullActionDialog({
  repositoryId,
  detail: initialDetail,
  kind,
  mergeStatus,
  comment,
  onClose,
  onCompleted,
}: PullActionContext & {
  kind: ActionKind
  mergeStatus?: MergeStatus
  comment?: PullComment
  onClose: () => void
  onCompleted: (message: string) => void
}) {
  const uiText = useInterfaceText()

  // A background refresh must not reverse the operation being confirmed.
  // The server still validates this captured head and account before writing.
  const detail = useRef(initialDetail).current
  const { request, connected } = useSelectedWorkspace(selectRequestAndConnected)
  const draftKey = usePullStateKey(
    repositoryId,
    detail.pull.number,
    detail.pull.connectionId,
    detail.pull.url,
  )
  const keepsDraft = kind === 'comment' || kind === 'review'
  const draft = usePullTextDraft(kind === 'review' ? 'review' : 'comment', draftKey)
  const [formBody, setFormBody] = useApplicationState(kind === 'edit' ? detail.pull.body : '')
  const [body, setBody] = keepsDraft ? [draft.text, draft.setText] : [formBody, setFormBody]
  const checklist = useMemo(() => (kind === 'edit' ? pullDescriptionTasks(body) : []), [kind, body])
  const [title, setTitle] = useApplicationState(detail.pull.title)
  const [base, setBase] = useApplicationState(
    detail.pull.base
      .replace(/^refs\/heads\//, '')
      .split(':')
      .at(-1) ?? '',
  )
  const [event, setEvent] = useApplicationState<'comment' | 'approve' | 'request-changes'>(
    detail.capabilities?.reviewDecisions[0] ?? 'comment',
  )
  const [initialBase] = useApplicationState(base)
  // Settings → General → Pull requests → Merge method, when this forge offers it.
  const [method, setMethod] = useApplicationState<'merge' | 'squash' | 'rebase'>(() => {
    const preferred = readAppPreferences().mergeMethod
    const offered = detail.capabilities?.mergeMethods ?? []
    return preferred !== 'auto' && offered.includes(preferred) ? preferred : (offered[0] ?? 'merge')
  })
  const [reviewers, setReviewers] = useApplicationState('')
  const [teams, setTeams] = useApplicationState('')
  const [operation, setOperation] = useApplicationState<'add' | 'remove'>('add')
  const [confirmed, setConfirmed] = useApplicationState(false)
  const readinessHeading = useRef<HTMLHeadingElement>(null)
  const failuresId = useId()
  const [busy, setBusy] = useApplicationState(false)
  const pending = useRef(false)
  const [error, setError] = useApplicationState('')
  // Keep the revision the form opened against. Background refreshes must not
  // silently move a user's review or merge confirmation onto a different head.
  const [scope] = useApplicationState({
    number: detail.pull.number,
    headSha: detail.pull.headSha,
    expectedDestination: detail.destination ?? detail.pull.destination,
    connectionId: detail.pull.connectionId,
  })
  const currentFailures =
    mergeStatus?.headSha === scope.headSha
      ? mergeStatus.signals
          .filter((signal) => signal.tone === 'danger')
          .map((signal) => signal.label)
      : []
  const failureIdentity = JSON.stringify(currentFailures)
  const failureLabels = currentFailures.map((failure) =>
    failure === 'CI failed'
      ? 'Repository CI: failed'
      : failure.replace(/^Pipeline runs: /, 'Linked pipelines: '),
  )
  useEffect(() => setConfirmed(false), [failureIdentity, setConfirmed])
  const provider = forgeLabels[detail.pull.provider ?? 'github']
  const list = (value: string) => [...new Set(value.split(/[\s,]+/).filter(Boolean))]
  const payload = (): PullAction => {
    switch (kind) {
      case 'comment':
        return {
          ...scope,
          action: kind,
          body,
        }
      case 'review':
        return {
          ...scope,
          action: kind,
          body,
          event,
        }
      case 'resolve':
        return {
          ...scope,
          action: kind,
          threadId: comment?.threadId ?? '',
          resolved: !comment?.resolved,
        }
      case 'edit':
        return {
          ...scope,
          action: kind,
          title,
          body,
          ...(base.trim() && base.trim() !== initialBase
            ? {
                base: base.trim(),
              }
            : {}),
        }
      case 'reviewers':
        return {
          ...scope,
          action: kind,
          operation,
          reviewers: list(reviewers),
          teams: list(teams),
        }
      case 'merge':
        return {
          ...scope,
          action: kind,
          method,
          ...(body.trim()
            ? {
                message: body,
              }
            : {}),
        }
      case 'draft':
        return { ...scope, action: kind, draft: !detail.pull.draft }
      case 'auto-merge':
        return { ...scope, action: kind, enabled: !detail.pull.autoMergeEnabled, method }
      case 'update-branch':
      case 'close':
      case 'reopen':
        return {
          ...scope,
          action: kind,
        }
    }
  }
  const needsBody =
    kind === 'comment' ||
    (kind === 'review' &&
      event !== 'approve' &&
      !(detail.pull.provider === 'bitbucket' && event === 'request-changes'))
  const valid =
    !initialDetail.stale &&
    !initialDetail.refreshError &&
    (!needsBody || !!body.trim()) &&
    (kind !== 'edit' || !!title.trim()) &&
    ((kind !== 'merge' && !(kind === 'auto-merge' && !detail.pull.autoMergeEnabled)) ||
      confirmed) &&
    (kind !== 'reviewers' || !!(list(reviewers).length + list(teams).length))
  const submit = async () => {
    if (!valid || !connected || pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      const result = await request(
        '/api/scm/pulls/action',
        {
          repositoryId,
          ...payload(),
          expectedDestination: scope.expectedDestination,
          connectionId: scope.connectionId,
        },
        pullActionResultSchema,
      )
      if (keepsDraft) draft.confirmSubmitted(body)
      if (kind === 'review' && result.pendingReviewDecision) {
        setEvent(result.pendingReviewDecision)
        setError(
          result.message ??
            'Your comment was posted. The review decision still needs confirmation.',
        )
        onCompleted(result.message ?? 'Review comment posted; decision not confirmed.')
        return
      }
      onCompleted(
        result.message ||
          (result.status === 'merged'
            ? 'Pull request merged.'
            : result.status === 'queued'
              ? 'Merge queued.'
              : 'Pull request updated.'),
      )
      onClose()
    } catch (error) {
      setError(integrationMutationError(error))
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  const label =
    kind === 'resolve'
      ? comment?.resolved
        ? 'Reopen thread'
        : 'Resolve thread'
      : kind === 'draft'
        ? detail.pull.draft
          ? 'Mark ready for review'
          : 'Convert to draft'
        : kind === 'auto-merge'
          ? detail.pull.autoMergeEnabled
            ? 'Disable auto-merge'
            : 'Enable auto-merge'
          : kind === 'edit'
            ? 'Save changes'
            : kind === 'reviewers'
              ? operation === 'add'
                ? 'Request review'
                : 'Remove requests'
              : titles[kind]
  return (
    <Dialog
      open
      onOpenChange={(open, details) => {
        if (open) return
        if (busy || pending.current) return details.cancel()
        if (details.reason === 'escape-key') {
          const target = details.event?.target
          const editor =
            target instanceof HTMLElement &&
            target.closest<HTMLElement>(
              'input:not([type="checkbox"]), textarea, [contenteditable="true"]',
            )
          if (editor) {
            details.cancel()
            if (!details.event?.isComposing) editor.blur()
            return
          }
        }
        onClose()
      }}
    >
      <DialogContent
        className="flex max-h-[85dvh] flex-col overflow-hidden"
        initialFocus={() => readinessHeading.current}
      >
        <DialogHeader className="shrink-0">
          <DialogTitle>{kind === 'edit' ? 'Edit pull request' : label}</DialogTitle>
          <DialogDescription>
            {provider} · #{scope.number} · commit {scope.headSha.slice(0, 8)}
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex min-h-0 flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <div data-pull-action-body className="-mx-1 grid min-h-0 gap-4 overflow-y-auto px-1">
            {kind === 'edit' && (
              <>
                <FormField label={uiText('Title')}>
                  <Input
                    aria-label="PR title"
                    value={title}
                    disabled={busy}
                    maxLength={300}
                    onChange={(e) => setTitle(e.target.value)}
                  />
                </FormField>
                <FormField label="Base branch">
                  <Input
                    aria-label="PR base branch"
                    value={base}
                    disabled={busy}
                    onChange={(e) => setBase(e.target.value)}
                  />
                </FormField>
              </>
            )}
            {kind === 'review' && (
              <fieldset className="grid gap-3">
                <legend className="mb-3 text-sm font-medium">Review decision</legend>
                {detail.capabilities?.reviewDecisions.map((value) => (
                  <label
                    key={value}
                    className="flex items-start gap-3 rounded-lg p-2 hover:bg-muted/30"
                  >
                    <input
                      type="radio"
                      name="review-decision"
                      value={value}
                      checked={event === value}
                      disabled={busy}
                      onChange={() => setEvent(value)}
                      className="mt-1 accent-primary"
                    />
                    <span>
                      <span className="block text-sm font-medium">
                        {value === 'approve'
                          ? 'Approve'
                          : value === 'request-changes'
                            ? 'Request changes'
                            : 'Comment'}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {value === 'approve'
                          ? 'Approve merging these changes.'
                          : value === 'request-changes'
                            ? 'Request changes before merging.'
                            : 'Submit feedback without an approval decision.'}
                      </span>
                    </span>
                  </label>
                ))}
              </fieldset>
            )}
            {kind === 'reviewers' && (
              <>
                <FormField label="Reviewer action">
                  <ChoicePicker
                    aria-label="Reviewer action"
                    value={operation}
                    disabled={busy}
                    onValueChange={(value) => {
                      if (value === 'add' || value === 'remove') setOperation(value)
                    }}
                  >
                    <option value="add">Request review</option>
                    <option value="remove">Remove review request</option>
                  </ChoicePicker>
                </FormField>
                <FormField label="Reviewers">
                  <Input
                    aria-label="Reviewers"
                    placeholder="Usernames separated by commas"
                    value={reviewers}
                    disabled={busy}
                    onChange={(e) => setReviewers(e.target.value)}
                  />
                </FormField>
                {(detail.pull.provider === 'github' || !detail.pull.provider) && (
                  <FormField label="Teams">
                    <Input
                      aria-label="Review teams"
                      placeholder="Team slugs separated by commas"
                      value={teams}
                      disabled={busy}
                      onChange={(e) => setTeams(e.target.value)}
                    />
                  </FormField>
                )}
                <p className="text-xs text-muted-foreground">
                  {operation === 'remove'
                    ? 'Removes requests for the selected people'
                    : 'Requests review from the selected people'}
                  {detail.pull.provider === 'github' ? ' and teams' : ''}. Other requests remain.
                </p>
              </>
            )}
            {(kind === 'merge' || (kind === 'auto-merge' && !detail.pull.autoMergeEnabled)) && (
              <>
                <p className="break-words text-sm">
                  {kind === 'auto-merge' ? 'Automatically merge' : 'Merge'}{' '}
                  <strong>{detail.pull.title}</strong> into <code>{detail.pull.base}</code>.
                </p>
                <section aria-label="Merge readiness" className="space-y-3 rounded-lg border p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3
                      ref={readinessHeading}
                      tabIndex={-1}
                      className="text-sm font-medium outline-none!"
                    >
                      Repository merge status
                    </h3>
                    {mergeStatus?.headSha === scope.headSha && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={
                          busy || mergeStatus.checks.busy || !mergeStatus.checks.readConnected
                        }
                        onClick={mergeStatus.checks.refresh}
                      >
                        <RefreshCw
                          aria-hidden
                          className={`size-3.5 ${mergeStatus.checks.busy ? 'animate-spin' : ''}`}
                        />
                        {mergeStatus.checks.busy
                          ? uiText('Loading…')
                          : mergeStatus.checks.error
                            ? 'Retry checks'
                            : mergeStatus.checks.ready
                              ? 'Refresh checks'
                              : 'Load checks'}
                      </Button>
                    )}
                  </div>
                  {mergeStatus?.headSha === scope.headSha ? (
                    <>
                      <Signal signal={mergeStatus.providerReadiness} />
                      {currentFailures.length > 0 && (
                        <ul
                          id={failuresId}
                          aria-label="Current merge failures"
                          className="space-y-1 text-xs text-status-error"
                        >
                          {failureLabels.map((failure) => (
                            <li key={failure}>{failure}</li>
                          ))}
                        </ul>
                      )}
                      <Disclosure title="Status sources">
                        <div className="pt-3">
                          <PullStatusSources sources={mergeStatus.sources} />
                        </div>
                      </Disclosure>
                      {mergeStatus.warnings.map((warning) => (
                        <p
                          key={warning}
                          className="text-xs text-muted-foreground [overflow-wrap:anywhere]"
                        >
                          {warning}
                        </p>
                      ))}
                    </>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      Status for reviewed commit {scope.headSha.slice(0, 8)} is not loaded. Close
                      this dialog to review the current revision.
                    </p>
                  )}
                  <p className="text-xs text-muted-foreground">
                    {kind === 'auto-merge'
                      ? 'Auto-merge waits for the provider’s requirements. Later commits may change these statuses.'
                      : 'The provider enforces repository requirements.'}
                  </p>
                </section>
                <FormField label="Merge method">
                  <ChoicePicker
                    aria-label="Merge method"
                    value={method}
                    disabled={busy}
                    onValueChange={(value) => {
                      if (value === 'merge' || value === 'squash' || value === 'rebase')
                        setMethod(value)
                    }}
                  >
                    {detail.capabilities?.mergeMethods.map((value) => (
                      <option key={value} value={value}>
                        {value === 'merge'
                          ? 'Merge commit'
                          : value === 'squash'
                            ? 'Squash and merge'
                            : 'Rebase and merge'}
                      </option>
                    ))}
                  </ChoicePicker>
                </FormField>
                <label className="flex items-start gap-2 text-xs leading-relaxed">
                  <Checkbox
                    checked={confirmed}
                    aria-describedby={currentFailures.length > 0 ? failuresId : undefined}
                    disabled={busy}
                    onCheckedChange={(value) => setConfirmed(value === true)}
                    aria-label={
                      (kind === 'auto-merge'
                        ? 'Confirm automatic merge when GitHub’s requirements pass, including later commits pushed to this PR'
                        : detail.pull.provider === 'bitbucket'
                          ? `Confirm merge of current source branch. Studio checks viewed revision ${scope.headSha.slice(0, 8)} before submitting; later pushes may also be merged`
                          : 'Confirm merge of reviewed commit') +
                      (currentFailures.length > 0
                        ? `. Acknowledge current failures: ${failureLabels.join('; ')}`
                        : '')
                    }
                  />
                  <span>
                    {kind === 'auto-merge' ? (
                      <>
                        I understand this PR will merge when GitHub’s requirements pass, including
                        later commits pushed to this PR.
                      </>
                    ) : detail.pull.provider === 'bitbucket' ? (
                      <>
                        I confirm merging the current source branch. Studio checks viewed revision{' '}
                        {scope.headSha.slice(0, 8)} before submitting; later pushes may also be
                        merged.
                      </>
                    ) : (
                      <>I confirm merging reviewed commit {scope.headSha.slice(0, 8)}.</>
                    )}
                    {currentFailures.length > 0 && <> I acknowledge the failures listed above.</>}
                  </span>
                </label>
              </>
            )}
            {kind === 'merge' && (
              <FormField label="Commit message (optional)">
                <Textarea
                  placeholder="Optional commit message…"
                  value={body}
                  onChange={(event) => setBody(event.target.value)}
                  disabled={busy}
                  rows={4}
                />
              </FormField>
            )}
            {['comment', 'review', 'edit'].includes(kind) && (
              <PullMarkdownEditor
                label={
                  kind === 'edit'
                    ? uiText('Description')
                    : kind === 'review' && !needsBody
                      ? 'Review (optional)'
                      : 'Comment'
                }
                placeholder={kind === 'edit' ? 'Describe this pull request…' : undefined}
                value={body}
                onChange={setBody}
                disabled={busy}
                baseURL={detail.pull.url}
              />
            )}
            {!!checklist.length && (
              <fieldset className="grid gap-2 text-sm">
                <legend className="mb-2 font-medium">{uiText('Description checklist')}</legend>
                {checklist.map((item) => (
                  <label key={item.offset} className="flex items-start gap-2">
                    <Checkbox
                      aria-label={item.label}
                      checked={item.checked}
                      disabled={busy}
                      onCheckedChange={(checked) =>
                        setBody((current) =>
                          current === body
                            ? togglePullDescriptionTask(current, item, checked === true)
                            : current,
                        )
                      }
                    />
                    <span className="break-words">{item.label}</span>
                  </label>
                ))}
              </fieldset>
            )}
            {kind === 'close' && (
              <p className="text-sm">Close this pull request without merging its changes?</p>
            )}
            {kind === 'draft' && (
              <p className="text-sm">
                {detail.pull.draft
                  ? 'Mark this pull request ready and notify its reviewers?'
                  : 'Return this pull request to draft while work continues?'}
              </p>
            )}
            {kind === 'update-branch' && (
              <p className="text-sm text-muted-foreground">
                Use GitHub Update branch to merge the latest {detail.pull.base} into this PR.
                Published commits stay intact. Repository rules determine whether approvals remain
                valid.
              </p>
            )}
            {kind === 'auto-merge' && detail.pull.autoMergeEnabled && (
              <p className="text-sm">
                Stop automatically merging this pull request when its requirements pass?
              </p>
            )}
            {kind === 'reopen' && <p className="text-sm">Reopen this pull request for review?</p>}
            {kind === 'resolve' && (
              <p className="text-sm">
                {comment?.resolved
                  ? 'Mark this review thread as needing attention again?'
                  : 'Mark this review thread as resolved?'}
              </p>
            )}
          </div>
          <div className="studio-scroll-gutter-match -mx-1 -mb-1 shrink-0 px-1 pb-1">
            <div className="space-y-4 border-t pt-4">
              {error && (
                <div role="alert" className="space-y-2 text-xs text-destructive">
                  <p>{error}</p>
                  <p>If the response was lost after submission, refresh the PR before retrying.</p>
                </div>
              )}
              <div className="flex flex-wrap justify-end gap-2">
                <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
                  {keepsDraft && body.trim() ? uiText('Keep draft') : uiText('Cancel')}
                </Button>
                <Button type="submit" disabled={!valid || busy || !connected}>
                  {busy ? uiText('Submitting…') : label}
                </Button>
              </div>
            </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function PullCommentComposer({ repositoryId, detail, onDone }: PullActionContext) {
  const { request, connected } = useSelectedWorkspace(selectRequestAndConnected)
  const draftKey = usePullStateKey(
    repositoryId,
    detail.pull.number,
    detail.pull.connectionId,
    detail.pull.url,
  )
  const { text: body, setText: setBody, confirmSubmitted } = usePullTextDraft('comment', draftKey)
  const [busy, setBusy] = useApplicationState(false)
  const [error, setError] = useApplicationState('')
  const [notice, setNotice] = useApplicationState('')
  const pending = useRef(false)
  const [baseline, setBaseline] = useApplicationState({
    expectedDestination: detail.destination ?? detail.pull.destination,
    headSha: detail.pull.headSha,
    connectionId: detail.pull.connectionId,
  })
  useEffect(() => {
    if (!body && !busy)
      setBaseline({
        expectedDestination: detail.destination ?? detail.pull.destination,
        headSha: detail.pull.headSha,
        connectionId: detail.pull.connectionId,
      })
  }, [
    body,
    busy,
    detail.destination,
    detail.pull.destination,
    detail.pull.headSha,
    detail.pull.connectionId,
  ])
  if (!detail.capabilities?.actions.includes('comment')) return null
  const submit = async () => {
    if (pending.current || !connected || !body.trim()) return
    pending.current = true
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await request(
        '/api/scm/pulls/action',
        {
          repositoryId,
          number: detail.pull.number,
          headSha: baseline.headSha,
          expectedDestination: baseline.expectedDestination,
          connectionId: baseline.connectionId,
          action: 'comment',
          body,
        },
        pullActionResultSchema,
      )
      confirmSubmitted(body)
      setNotice('Comment posted.')
      onDone()
    } catch (error) {
      setError(
        `${integrationMutationError(error)} Refresh the PR before retrying if the response was lost.`,
      )
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  return (
    <form
      aria-label="Add a pull request comment"
      className="mt-6 space-y-3"
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <PullMarkdownEditor
        value={body}
        onChange={setBody}
        disabled={busy}
        baseURL={detail.pull.url}
      />
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="text-xs text-muted-foreground">
          {notice}
        </p>
      )}
      <div className="flex justify-end">
        <Button type="submit" disabled={busy || !connected || !body.trim()}>
          {busy ? 'Posting…' : 'Comment'}
        </Button>
      </div>
    </form>
  )
}
