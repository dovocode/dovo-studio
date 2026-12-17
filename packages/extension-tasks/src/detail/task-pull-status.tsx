import { useState } from 'react'
import {
  Layers,
  Wrench,
  CircleCheck,
  CircleX,
  CircleDashed,
  GitMerge,
  GitCompareArrows,
} from 'lucide-react'
import {
  randomUUID,
  fixChecksPrompt,
  fixConflictsPrompt,
  pullStatusLabel,
  pullStackLabel,
  taskPullStatusFor,
} from '@dovo/protocol'
import { responses, type Task, type WorkspaceContextValue } from '@dovo/studio-core'
import { useSelectedWorkspace } from '../workspace-selector'
import { PullRequestIcon, pullRequestIconTone, Button, cn } from '@dovo/studio-ui'

const selectPullStatus = (store: WorkspaceContextValue) => ({
  request: store.request,
  connected: store.connected,
})

/** The task's pull request at a glance, with a one-click fix request when checks fail. */
export function TaskPullStatus({
  task,
  onPullLink,
  panel = false,
  title,
  url,
}: {
  task: Task
  panel?: boolean
  title?: string
  url?: string
  onPullLink?: (url: string) => boolean
}) {
  const { request, connected } = useSelectedWorkspace(selectPullStatus)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const status = url ? taskPullStatusFor(task, url) : task.pullStatus
  if (!status) return null
  const failing = status.state === 'open' && status.checks === 'failed'
  const tone =
    status.state === 'merged'
      ? 'text-status-done'
      : status.state === 'closed' || failing
        ? 'text-destructive'
        : status.checks === 'passed'
          ? 'text-status-success'
          : 'text-muted-foreground'
  const sendPrompt = (text: string) => {
    if (busy) return
    setBusy(true)
    setError('')
    void request('/api/tasks/message', { id: task.id, messageId: randomUUID(), text }, responses.ok)
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
      .finally(() => setBusy(false))
  }
  const fix = () => sendPrompt(fixChecksPrompt(status))
  const resolveConflicts = () => sendPrompt(fixConflictsPrompt(status))
  return (
    <span
      className={
        panel
          ? 'studio-project-pull flex min-w-0 flex-wrap items-start'
          : 'inline-flex min-w-0 flex-wrap items-center gap-1'
      }
    >
      <a
        href={status.url}
        onClick={(event) => {
          if (onPullLink?.(status.url)) event.preventDefault()
        }}
        target="_blank"
        rel="noreferrer"
        aria-label={
          title ? `Open PR #${status.number}: ${title}. ${pullStatusLabel(status)}` : undefined
        }
        title={[
          title,
          status.failedChecks?.length ? `Failing: ${status.failedChecks.join(', ')}` : status.url,
        ]
          .filter(Boolean)
          .join(' · ')}
        className={cn(
          panel
            ? 'studio-project-row min-w-0 flex-1 items-start'
            : 'inline-flex min-w-0 items-center gap-1 truncate hover:underline',
          pullRequestIconTone(status.state, status.draft),
        )}
      >
        {status.stack ? (
          <Layers
            size={panel ? 18 : 12}
            className={cn('shrink-0', pullRequestIconTone(status.state, status.draft))}
          />
        ) : (
          <PullRequestIcon size={panel ? 18 : 10} state={status.state} draft={status.draft} />
        )}
        {panel ? (
          <span className="min-w-0 flex-1" title={title}>
            <span className="block truncate">{title || `Pull request #${status.number}`}</span>
            <span
              className="mt-1.5 flex items-center gap-3 text-xs"
              aria-label={pullStatusLabel(status)}
            >
              #{status.number}
              {status.state === 'merged' ? (
                <GitMerge size={15} className={tone} />
              ) : status.checks === 'passed' ? (
                <CircleCheck size={15} className={tone} />
              ) : status.checks === 'failed' || status.state === 'closed' ? (
                <CircleX size={15} className={tone} />
              ) : status.checks === 'pending' ? (
                <CircleDashed size={15} className={tone} />
              ) : null}
              {status.stack && <span>{pullStackLabel(status.stack)}</span>}
            </span>
          </span>
        ) : (
          <span className="truncate">
            {pullStatusLabel(status)}
            {status.stack ? ` · ${pullStackLabel(status.stack)}` : ''}
          </span>
        )}
      </a>
      {failing && task.status !== 'running' && (
        <Button
          size="sm"
          variant="ghost"
          className="h-5 gap-1 px-1.5 text-[0.625rem]"
          disabled={!connected || busy}
          title={error || 'Ask the agent to fix the failing checks in this thread'}
          onClick={fix}
        >
          <Wrench className="size-3" />
          Fix checks
        </Button>
      )}
      {panel && status.state === 'open' && task.status !== 'running' && (
        <Button
          size="sm"
          variant="ghost"
          className="h-5 gap-1 px-1.5 text-[0.625rem]"
          disabled={!connected || busy}
          title="Ask the agent to resolve merge conflicts in this thread without creating a new worktree"
          onClick={resolveConflicts}
        >
          <GitCompareArrows className="size-3" />
          Resolve conflicts
        </Button>
      )}
      {error && (
        <span role="alert" className="basis-full whitespace-normal text-xs text-destructive">
          {error}
        </span>
      )}
    </span>
  )
}
