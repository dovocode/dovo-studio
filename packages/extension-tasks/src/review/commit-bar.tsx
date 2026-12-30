import { useState } from 'react'
import { Schema } from 'effect'
import { Ellipsis, Sparkles } from 'lucide-react'
import {
  containerSandboxEnabled,
  detectMergeConflictFiles,
  mutableStruct,
  randomUUID,
  responses,
  taskContainerSandbox,
} from '@dovo/protocol'
import { useWorkspace, type Task } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button, Checkbox, Textarea } from '@dovo/studio-ui'
import { useReviewDraftText } from './review-drafts'
import { ReviewDrawer } from './tools/review-tools'

const messageSchema = mutableStruct({ message: Schema.String })
const commitSchema = mutableStruct({
  commit: Schema.String,
  pushError: Schema.optional(Schema.String),
})

/** Commit everything in the task's checkout from Changes, with a message the title model can
 * write from the conversation and the diff. */
export function CommitBar({
  task,
  revision = '',
  onReference,
}: {
  task: Task
  /** Changes when the working tree changes, so the plan for stacked PRs stays current. */
  revision?: string
  onReference?: (text: string) => void
}) {
  const { request, connected, workspace, snapshot } = useWorkspace()
  const uiText = useInterfaceText()
  const sandboxed = containerSandboxEnabled(
    taskContainerSandbox(
      task,
      snapshot?.defaults,
      workspace.repositories.find((repo) => repo.id === task.repositoryId),
    ),
  )
  const [message, setMessage, readDraft] = useReviewDraftText(task, 'commit')
  const [busy, setBusy] = useState<'' | 'write' | 'commit' | 'commit-push' | 'push'>('')
  const [cancelingPush, setCancelingPush] = useState(false)
  const [status, setStatus] = useState('')
  const [suggestion, setSuggestion] = useState('')
  const [pushPending, setPushPending] = useState(false)
  const [stagedOnly, setStagedOnly] = useState(false)
  const [resolvingConflicts, setResolvingConflicts] = useState(false)
  const [stackOpen, setStackOpen] = useState(false)
  const [toolsOpen, setToolsOpen] = useState(false)
  const conflictedFiles = detectMergeConflictFiles(task.files)
  const hasMergeConflicts = conflictedFiles.length > 0
  const resolveConflicts = () => {
    if (!connected || resolvingConflicts || !hasMergeConflicts) return
    setResolvingConflicts(true)
    setStatus('')
    const fileList = conflictedFiles.slice(0, 12).join(', ')
    void request(
      '/api/tasks/message',
      {
        id: task.id,
        messageId: randomUUID(),
        text: `Resolve the Git merge conflicts in ${fileList}, keep the intended behavior from both sides, and verify with tests.`,
        attachmentIds: [],
      },
      responses.ok,
    )
      .then(() => setStatus('Asked the agent to resolve the merge conflicts.'))
      .catch((cause: unknown) => setStatus(cause instanceof Error ? cause.message : String(cause)))
      .finally(() => setResolvingConflicts(false))
  }
  const canStageOnly = snapshot?.hunkStagingSupported === true
  const canCancelPush = snapshot?.gitPushCancelSupported === true
  const canStack =
    snapshot?.frontierWorkflowsSupported === true && !task.example && task.files.length >= 2
  // A staged-only commit is a choice that changes the result, so it stays in view.
  const showTools = (canStageOnly || canStack) && (toolsOpen || stagedOnly)
  const pushing = busy === 'push' || busy === 'commit-push'
  const cancelPush = () => {
    if (!pushing || cancelingPush || !connected) return
    setCancelingPush(true)
    void request(
      '/api/scm/push/cancel',
      { repositoryId: task.repositoryId, taskId: task.id },
      responses.ok,
    )
      .catch(() => {})
      .finally(() => setCancelingPush(false))
  }
  if (!task.files.length && !status) return null
  const idle = connected && !busy && task.status !== 'running'
  const write = () => {
    if (!idle) return
    setSuggestion('')
    setBusy('write')
    setStatus('')
    void request('/api/tasks/commit-message', { id: task.id }, messageSchema)
      .then((result) => {
        setMessage((current) => {
          if (!current.trim()) return result.message
          setSuggestion(result.message)
          return current
        })
      })
      .catch((cause: unknown) => setStatus(cause instanceof Error ? cause.message : String(cause)))
      .finally(() => setBusy(''))
  }
  const commit = (push: boolean) => {
    if (!idle || !message.trim()) return
    const submitted = readDraft()
    setBusy(push ? 'commit-push' : 'commit')
    setStatus('')
    void request(
      '/api/tasks/commit',
      { id: task.id, message, push, ...(canStageOnly && stagedOnly ? { stagedOnly: true } : {}) },
      commitSchema,
    )
      .then((result) => {
        setMessage((current) => (readDraft() === submitted ? '' : current))
        setSuggestion('')
        setPushPending(!!result.pushError)
        setStatus(
          result.pushError
            ? `Committed ${result.commit.slice(0, 8)}, but push failed: ${result.pushError}`
            : `Committed ${result.commit.slice(0, 8)}${push ? ' and pushed' : ''}.`,
        )
      })
      .catch((cause: unknown) => setStatus(cause instanceof Error ? cause.message : String(cause)))
      .finally(() => setBusy(''))
  }
  const push = () => {
    if (!idle) return
    setBusy('push')
    void request(
      '/api/scm/push',
      { repositoryId: task.repositoryId, taskId: task.id },
      responses.ok,
    )
      .then(() => {
        setPushPending(false)
        setStatus('Branch pushed.')
      })
      .catch((cause: unknown) => setStatus(cause instanceof Error ? cause.message : String(cause)))
      .finally(() => setBusy(''))
  }
  return (
    <section aria-label="Commit" className="shrink-0 space-y-1.5 px-3 py-2 text-xs">
      {hasMergeConflicts && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 border-l-2 border-l-status-danger pl-3 text-status-danger"
        >
          <span>
            Merge conflicts detected in {conflictedFiles.length}{' '}
            {conflictedFiles.length === 1 ? 'file' : 'files'}:{' '}
            {conflictedFiles.slice(0, 3).join(', ')}
            {conflictedFiles.length > 3 ? ` (+${conflictedFiles.length - 3} more)` : ''}
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 px-2.5 text-xs"
            disabled={!connected || resolvingConflicts || task.status === 'running'}
            onClick={resolveConflicts}
          >
            {resolvingConflicts ? uiText('Sending…') : 'Ask agent to resolve'}
          </Button>
        </div>
      )}
      <div className="flex flex-wrap items-start gap-1">
        <div className="relative min-w-48 flex-1">
          <Textarea
            aria-label="Commit message"
            placeholder="Commit message"
            rows={1}
            value={message}
            maxLength={4000}
            readOnly={busy === 'commit' || busy === 'commit-push' || busy === 'push'}
            onChange={(event) => setMessage(event.target.value)}
            onKeyDown={(event) => {
              if (
                (event.metaKey || event.ctrlKey) &&
                event.key === 'Enter' &&
                message.trim() &&
                idle
              ) {
                event.preventDefault()
                commit(event.shiftKey)
              }
            }}
            className="field-sizing-content max-h-32 min-h-7.5 resize-none py-1.5 pl-2.5 pr-8 text-xs"
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Write the commit message"
            title="Write the message from the conversation and changes"
            className="absolute right-0.5 top-0.5 size-6.5 text-ink-tertiary hover:text-ink-primary"
            disabled={!idle || !task.files.length}
            onClick={write}
          >
            <Sparkles
              className={busy === 'write' ? 'size-3.5 motion-safe:animate-pulse' : 'size-3.5'}
            />
          </Button>
        </div>
        <Button
          size="sm"
          variant="outline"
          className="h-7.5 px-2.5 text-xs"
          disabled={!idle || !message.trim() || !task.files.length || hasMergeConflicts}
          title={
            canStageOnly && stagedOnly
              ? 'Commits only currently staged files and hunks (⌘/Ctrl+Enter)'
              : 'Stages every change in this checkout, then commits (⌘/Ctrl+Enter)'
          }
          onClick={() => commit(false)}
        >
          {canStageOnly && stagedOnly ? 'Commit staged' : 'Commit all'}
        </Button>
        <Button
          size="sm"
          className="h-7.5 px-2.5 text-xs"
          disabled={!idle || !message.trim() || !task.files.length || hasMergeConflicts}
          title="Stages every change, commits, and pushes (⌘/Ctrl+Shift+Enter)"
          onClick={() => commit(true)}
        >
          Commit &amp; push
        </Button>
        {pushPending && !pushing && (
          <Button size="sm" className="h-7.5 px-2.5 text-xs" disabled={!idle} onClick={push}>
            Retry push
          </Button>
        )}
        {pushing && canCancelPush && (
          <Button
            size="sm"
            variant="outline"
            className="h-7.5 px-2.5 text-xs"
            disabled={cancelingPush || !connected}
            onClick={cancelPush}
          >
            {cancelingPush ? 'Canceling…' : 'Cancel push'}
          </Button>
        )}
        {(canStageOnly || canStack) && (
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="size-7.5 text-ink-secondary hover:text-ink-primary"
            aria-label={uiText('More commit options')}
            aria-expanded={showTools}
            onClick={() => setToolsOpen(!showTools)}
          >
            <Ellipsis aria-hidden="true" className="size-3.5" />
          </Button>
        )}
      </div>
      {showTools && (
        <div className="flex flex-wrap items-center gap-3">
          {canStageOnly && (
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-ink-secondary">
              <Checkbox
                aria-label="Commit staged hunks only"
                checked={stagedOnly}
                onCheckedChange={(checked) => setStagedOnly(Boolean(checked))}
              />
              <span>Staged only</span>
            </label>
          )}
          {canStack && (
            <Button
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs text-ink-secondary hover:text-ink-primary"
              onClick={() => setStackOpen(true)}
            >
              {uiText('Split into stacked PRs')}
            </Button>
          )}
        </div>
      )}
      {canStack && (
        <ReviewDrawer
          tool={stackOpen ? 'stack' : undefined}
          taskId={task.id}
          revision={revision}
          onClose={() => setStackOpen(false)}
          onReference={onReference}
        />
      )}
      {suggestion && (
        <div className="space-y-1.5 border-l-2 border-l-status-info pl-3">
          <p className="text-ink-tertiary">Generated message</p>
          <pre className="whitespace-pre-wrap break-words font-sans">{suggestion}</pre>
          <div className="flex flex-wrap gap-1">
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2.5 text-xs"
              disabled={!!busy}
              onClick={() => {
                setMessage(suggestion)
                setSuggestion('')
              }}
            >
              Use generated message
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs text-ink-secondary hover:text-ink-primary"
              onClick={() => setSuggestion('')}
            >
              Keep my message
            </Button>
          </div>
        </div>
      )}
      {sandboxed && (
        <p className="text-micro text-ink-tertiary">
          {uiText(
            'Git hooks do not run for commits in a sandboxed thread. The agent can change files that hooks run.',
          )}
        </p>
      )}
      {status && (
        <p role="status" className="whitespace-pre-wrap break-words text-micro text-ink-secondary">
          {status}
        </p>
      )}
    </section>
  )
}
