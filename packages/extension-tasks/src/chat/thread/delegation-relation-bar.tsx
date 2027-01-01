import { useMemo, useState } from 'react'
import { ArrowUpLeft, ChevronLeft, ChevronRight, Play } from 'lucide-react'
import {
  compareTimestampsDescending,
  resumeParentResponseSchema,
  taskBudgetUsage,
  type Task,
} from '@dovo/protocol'
import { useWorkspaceSelector } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button } from '@dovo/studio-ui'
import { childAccessLabel } from '../../detail/active-subagents-strip'

export function summarizeSubagentUsage(children: readonly Task[]): {
  count: number
  tokens: number
  estimatedCostUsd: number
} {
  let tokens = 0
  let estimatedCostUsd = 0
  for (const child of children) {
    const usage = taskBudgetUsage(child)
    if (usage.tokens !== undefined) tokens += usage.tokens
    for (const turn of child.turns ?? []) {
      if (typeof turn.estimatedCostUsd === 'number' && Number.isFinite(turn.estimatedCostUsd)) {
        estimatedCostUsd += Math.max(0, turn.estimatedCostUsd)
      }
    }
  }
  return {
    count: children.length,
    tokens,
    estimatedCostUsd: Math.round(estimatedCostUsd * 10_000) / 10_000,
  }
}

export function formatSubagentUsageLabel(summary: {
  count: number
  tokens: number
  estimatedCostUsd: number
}): string {
  if (!summary.count || (summary.tokens <= 0 && summary.estimatedCostUsd <= 0)) return ''
  const parts: string[] = []
  if (summary.tokens > 0) {
    parts.push(
      summary.tokens >= 1000
        ? `${(summary.tokens / 1000).toFixed(summary.tokens >= 100_000 ? 0 : 1)}k tok`
        : `${summary.tokens} tok`,
    )
  }
  if (summary.estimatedCostUsd > 0) {
    parts.push(`~$${summary.estimatedCostUsd.toFixed(summary.estimatedCostUsd < 0.01 ? 4 : 2)}`)
  }
  return `${summary.count} ${summary.count === 1 ? 'subagent' : 'subagents'} (${parts.join(' · ')})`
}

/**
 * Surfaces explicit parent↔child thread relationships and recovery controls:
 * - On a delegated child thread: links to the parent thread with live parent status and a
 *   one-click "Resume parent" button when the child is finished and the parent is idle/paused.
 * - On a parent thread: shows when finished child results are waiting in `subagentInbox`
 *   while the parent is idle or paused, with a one-click "Resume parent" button, plus
 *   subagent token & cost rollup across delegated child threads.
 */
export function DelegationRelationBar({
  task,
  onOpenParent,
  onOpenSibling,
}: {
  task: Task
  onOpenParent: (parentId: string) => void
  onOpenSibling?: (siblingId: string) => void
}) {
  const uiText = useInterfaceText()
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  const parentId = task.delegation?.parentTaskId
  const allTasks = useWorkspaceSelector((state) => state.workspace.tasks)
  const parent = useMemo(
    () => (parentId ? allTasks.find((item) => item.id === parentId) : undefined),
    [allTasks, parentId],
  )
  const delegatedChildren = useMemo(
    () =>
      allTasks.filter(
        (item) =>
          !item.archivedAt &&
          (item.delegation?.parentTaskId === task.id || item.sideThread?.parentTaskId === task.id),
      ),
    [allTasks, task.id],
  )
  const childRollup = useMemo(() => summarizeSubagentUsage(delegatedChildren), [delegatedChildren])
  const childRollupLabel = useMemo(() => formatSubagentUsageLabel(childRollup), [childRollup])
  const siblings = useMemo(() => {
    if (!parentId) return []
    return allTasks
      .filter((item) => !item.archivedAt && item.delegation?.parentTaskId === parentId)
      .sort(
        (a, b) => compareTimestampsDescending(a.createdAt, b.createdAt) || a.id.localeCompare(b.id),
      )
  }, [allTasks, parentId])
  const siblingIndex = siblings.findIndex((item) => item.id === task.id)
  const prevSibling = siblingIndex > 0 ? siblings[siblingIndex - 1] : undefined
  const nextSibling =
    siblingIndex >= 0 && siblingIndex + 1 < siblings.length ? siblings[siblingIndex + 1] : undefined
  const agents = useWorkspaceSelector((state) => state.workspace.agents)
  const request = useWorkspaceSelector((state) => state.request)
  const connected = useWorkspaceSelector((state) => state.connected)
  const parentChildResumeSupported = useWorkspaceSelector(
    (state) => state.snapshot?.parentChildResumeSupported === true,
  )

  const unreadInbox = task.subagentInbox?.length ?? 0
  const showChildBar = Boolean(parentId && parent && !parent.archivedAt)
  const showParentInboxBar = !showChildBar && task.status !== 'running' && unreadInbox > 0
  const showParentRollupBar = !showChildBar && !showParentInboxBar && Boolean(childRollupLabel)

  if (!showChildBar && !showParentInboxBar && !showParentRollupBar) return null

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
          {onOpenSibling && siblings.length > 1 && siblingIndex >= 0 && (
            <div className="flex items-center gap-0.5 text-micro text-muted-foreground">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                aria-label="Previous sibling subagent"
                className="h-6 w-6 p-0 text-muted-foreground hover:text-foreground"
                disabled={!prevSibling}
                onClick={() => prevSibling && onOpenSibling(prevSibling.id)}
              >
                <ChevronLeft className="size-3.5" />
              </Button>
              <span className="px-1 tabular-nums">
                {siblingIndex + 1} of {siblings.length}
              </span>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                aria-label="Next sibling subagent"
                className="h-6 w-6 p-0 text-muted-foreground hover:text-foreground"
                disabled={!nextSibling}
                onClick={() => nextSibling && onOpenSibling(nextSibling.id)}
              >
                <ChevronRight className="size-3.5" />
              </Button>
            </div>
          )}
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
      ) : showParentInboxBar ? (
        <>
          <span className="min-w-0 flex-1 truncate text-muted-foreground">
            {unreadInbox} finished child {unreadInbox === 1 ? 'result' : 'results'} waiting
            {task.queuePaused ? ' (parent paused)' : ''}
            {childRollupLabel ? ` · ${childRollupLabel}` : ''}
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
      ) : (
        <span className="min-w-0 flex-1 truncate text-muted-foreground tabular-nums">
          Delegated usage: {childRollupLabel}
        </span>
      )}
      {error && (
        <span role="alert" className="w-full text-micro text-destructive">
          {error}
        </span>
      )}
    </div>
  )
}
