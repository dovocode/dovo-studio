import { useState } from 'react'
import { ArrowUpLeft, Play } from 'lucide-react'
import { resumeParentResponseSchema, type Task } from '@dovo/protocol'
import { useWorkspaceSelector } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button } from '@dovo/studio-ui'
import { childAccessLabel } from '../../detail/active-subagents-strip'

/**
 * Surfaces explicit parent↔child thread relationships and recovery controls:
 * - On a delegated child thread: links to the parent thread with live parent status and a
 *   one-click "Resume parent" button when the child is finished and the parent is idle/paused.
 * - On a parent thread: shows when finished child results are waiting in `subagentInbox`
 *   while the parent is idle or paused, with a one-click "Resume parent" button.
 */
export function DelegationRelationBar({
  task,
  onOpenParent,
}: {
  task: Task
  onOpenParent: (parentId: string) => void
}) {
  const uiText = useInterfaceText()
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  const parentId = task.delegation?.parentTaskId
  const parent = useWorkspaceSelector((state) =>
    parentId ? state.workspace.tasks.find((item) => item.id === parentId) : undefined,
  )
  const agents = useWorkspaceSelector((state) => state.workspace.agents)
  const request = useWorkspaceSelector((state) => state.request)
  const connected = useWorkspaceSelector((state) => state.connected)
  const parentChildResumeSupported = useWorkspaceSelector(
    (state) => state.snapshot?.parentChildResumeSupported === true,
  )

  const unreadInbox = task.subagentInbox?.length ?? 0
  const showChildBar = Boolean(parentId && parent && !parent.archivedAt)
  const showParentInboxBar = !showChildBar && task.status !== 'running' && unreadInbox > 0

  if (!showChildBar && !showParentInboxBar) return null

  const access = showChildBar ? childAccessLabel(task, agents) : undefined
  const childFinished = task.status !== 'running' && task.status !== 'draft'
  const parentIdle = parent ? parent.status !== 'running' : false
  const canResumeFromChild =
    showChildBar &&
    parentChildResumeSupported &&
    connected &&
    childFinished &&
    parentIdle &&
    (Boolean(parent?.queuePaused) ||
      (parent?.subagentInbox?.length ?? 0) > 0 ||
      task.delegation?.completion === 'pending' ||
      task.delegation?.completion === 'queued')

  const canResumeParent = showParentInboxBar && parentChildResumeSupported && connected

  const triggerResume = async () => {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const result = await request(
        '/api/tasks/resume-parent',
        { taskId: task.id },
        resumeParentResponseSchema,
      )
      setNotice(
        result.resumed || result.running
          ? 'Parent resumed with child results.'
          : 'Parent is up to date.',
      )
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      role="status"
      className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border-hairline bg-surface-inset/50 px-4 py-1.5 text-xs"
    >
      {showChildBar && parent ? (
        <>
          <span className="min-w-0 flex-1 truncate text-muted-foreground">
            Child of{' '}
            <button
              type="button"
              className="font-medium text-foreground underline-offset-2 hover:underline"
              onClick={() => onOpenParent(parent.id)}
            >
              {parent.title || parent.id}
            </button>
            {' · '}
            {parent.status === 'running'
              ? 'Parent running'
              : parent.queuePaused
                ? 'Parent paused'
                : 'Parent idle'}
            {access ? ` · ${uiText('Access')}: ${uiText(access)}` : ''}
            {notice ? ` · ${notice}` : ''}
          </span>
          <Button
            size="sm"
            variant="ghost"
            className="h-6 px-2 text-xs text-muted-foreground hover:text-foreground"
            onClick={() => onOpenParent(parent.id)}
          >
            <ArrowUpLeft className="mr-1 size-3" />
            Open parent
          </Button>
          {canResumeFromChild && (
            <Button
              size="sm"
              className="h-6 px-2 text-xs"
              disabled={busy}
              onClick={() => void triggerResume()}
            >
              <Play className="mr-1 size-3" />
              {busy ? 'Resuming…' : 'Resume parent'}
            </Button>
          )}
        </>
      ) : (
        <>
          <span className="min-w-0 flex-1 truncate text-muted-foreground">
            {unreadInbox} finished child {unreadInbox === 1 ? 'result' : 'results'} waiting
            {task.queuePaused ? ' (parent paused)' : ''}
            {notice ? ` · ${notice}` : ''}
          </span>
          {canResumeParent && (
            <Button
              size="sm"
              className="h-6 px-2 text-xs"
              disabled={busy}
              onClick={() => void triggerResume()}
            >
              <Play className="mr-1 size-3" />
              {busy ? 'Resuming…' : 'Resume parent'}
            </Button>
          )}
        </>
      )}
      {error && (
        <span role="alert" className="w-full text-micro text-destructive">
          {error}
        </span>
      )}
    </div>
  )
}
