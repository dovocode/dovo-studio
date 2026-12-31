import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { BackgroundRefreshIssue } from './background-refresh-notice'
import { useCallback, useId, useState } from 'react'
import { taskWaitingSchema, type taskWaitingRequestSchema } from '@dovo/protocol'
import {
  useTaskWaiting,
  useStudioHost,
  encodeWorkTarget,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import { useSelectedWorkspace, useWorkspaceLiveRef } from '../workspace-selector'
import { Eye, Link2, RefreshCw, X, ChevronRight } from 'lucide-react'
import {
  Button,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@dovo/studio-ui'

const selectTaskWaitingWorkspace = (store: WorkspaceContextValue) => ({
  request: store.request,
  connected: store.connected,
  activeRuntimeId: store.activeRuntimeId,
  connection: store.connection,
})
export function TaskWaitingPanel({
  taskId,
  panel = false,
  active = true,
  onPullLink,
}: {
  taskId: string
  active?: boolean
  panel?: boolean
  onPullLink?: (url: string) => boolean
}) {
  const uiText = useInterfaceText()

  const [expanded, setExpanded] = useState(false)
  const contentId = useId()
  const { openExternalLink, openPullLink, navigate, openThread } = useStudioHost()
  const { request, connected, activeRuntimeId, connection } = useSelectedWorkspace(
    selectTaskWaitingWorkspace,
  )
  const workspaceRef = useWorkspaceLiveRef()
  const [confirmation, setConfirmation] = useState<
    typeof taskWaitingRequestSchema.Type.unlink | undefined
  >(undefined)
  const read = useCallback(
    (input: typeof taskWaitingRequestSchema.Type) =>
      request('/api/tasks/waiting', input, taskWaitingSchema),
    [request],
  )
  const { data, error, refreshError, mutationError, busy, refresh } = useTaskWaiting(
    taskId,
    connected,
    read,
    JSON.stringify([activeRuntimeId, connection]),
    active,
  )
  const retry = useCallback(() => refresh(), [refresh])
  const watchingUrls = new Set(data?.dependencies.map((item) => item.url))
  const related = panel ? (data?.related?.filter((item) => !watchingUrls.has(item.url)) ?? []) : []
  if (connected && !error && !data?.dependencies.length && !related.length) return null
  const openPull = (url: string) => onPullLink?.(url) || openPullLink?.(url)
  const openRelated = (url: string) => {
    if (openPull(url)) return
    const task = workspaceRef.current.workspace?.tasks.find((task) => task.id === taskId)
    const work = task?.workItem
    if (task && work?.url === url) {
      const jiraSourceId = work.kind === 'issue' ? work.jiraSourceId : undefined
      navigate({
        viewId: work.kind === 'pipeline' ? 'pipelines' : jiraSourceId ? 'jira' : 'issues',
        entityId: encodeWorkTarget({
          runtimeId: activeRuntimeId ?? undefined,
          ...(jiraSourceId ? { jiraSourceId } : { repositoryId: task.repositoryId }),
          id: work.id,
          url,
        }),
      })
    } else if (openExternalLink) void openExternalLink(url)
    else window.open(url, '_blank', 'noopener,noreferrer')
  }
  return (
    <section
      aria-label="Related items and watchers"
      className={
        panel
          ? 'studio-project-section text-xs'
          : 'flex min-w-0 shrink-0 items-center gap-2 overflow-x-auto px-4 py-2 text-xs'
      }
    >
      {!connected && <p>Offline · Showing saved watches. Reconnect to update or stop them.</p>}
      <BackgroundRefreshIssue label="Watching" error={refreshError} retry={retry} />
      {mutationError && (
        <p role="alert" className="max-w-full break-words text-destructive">
          {mutationError}
        </p>
      )}
      {panel ? (
        <div className="mb-2 flex items-center gap-2 text-muted-foreground">
          {(() => {
            const deps = data?.dependencies ?? []
            const activeCount = deps.filter((item) => !item.pausedReason).length
            const errorCount = deps.filter((item) => Boolean(item.error)).length
            const pausedCount = deps.filter(
              (item) => Boolean(item.pausedReason) && !item.error,
            ).length
            const problemParts = [
              errorCount > 0 ? `${errorCount} failed` : '',
              pausedCount > 0 ? `${pausedCount} paused` : '',
            ].filter(Boolean)
            return (
              <button
                type="button"
                aria-expanded={expanded}
                aria-controls={contentId}
                className="flex min-w-0 flex-1 items-center gap-2 text-left"
                onClick={() => setExpanded((value) => !value)}
              >
                <ChevronRight size={14} className={expanded ? 'rotate-90' : ''} />
                <Eye size={16} />
                <span className="flex-1 text-xs font-medium">Watching</span>
                {problemParts.length > 0 && (
                  <span
                    role="status"
                    className={
                      errorCount > 0
                        ? 'rounded bg-destructive/15 px-1.5 py-0.5 text-micro font-medium text-destructive'
                        : 'rounded bg-status-warning/15 px-1.5 py-0.5 text-micro font-medium text-status-warning'
                    }
                  >
                    {problemParts.join(' · ')}
                  </span>
                )}
                <span
                  className="rounded bg-muted px-1.5 py-0.5 text-micro tabular-nums"
                  aria-label={`${activeCount} active watchers`}
                >
                  {activeCount}
                </span>
              </button>
            )
          })()}
          <Button
            size="sm"
            variant="ghost"
            aria-label="Refresh waiting items"
            disabled={!connected || busy}
            onClick={() => void refresh()}
          >
            <RefreshCw size={13} />
          </Button>
        </div>
      ) : (
        <Button
          size="sm"
          variant="ghost"
          aria-label="Refresh waiting items"
          disabled={!connected || busy}
          onClick={() => void refresh()}
        >
          <RefreshCw size={13} />
        </Button>
      )}
      <div id={contentId} hidden={panel && !expanded} className={panel ? undefined : 'contents'}>
        {panel && !data?.dependencies.length && (
          <p className="mb-2 text-micro text-muted-foreground">No active watches</p>
        )}
        <div className={panel ? 'flex flex-wrap gap-2' : 'contents'}>
          {data?.dependencies.map((item) => (
            <div
              key={JSON.stringify([item.kind, item.runtimeId, item.repositoryId, item.target])}
              className="inline-flex max-w-full shrink-0 items-center rounded-full bg-control-bg/75 transition-colors hover:bg-control-hover"
              title={[
                item.pausedReason ?? item.status,
                item.heldUntil && `Resumes after ${new Date(item.heldUntil).toLocaleString()}`,
                `Last check ${new Date(item.checkedAt).toLocaleString()}`,
                item.lastSuccessAt
                  ? `Last successful poll ${new Date(item.lastSuccessAt).toLocaleString()}`
                  : item.kind === 'pipeline' && 'No recorded successful poll',
                item.error,
              ]
                .filter(Boolean)
                .join(' · ')}
            >
              <Eye size={13} className="ml-2 shrink-0 text-muted-foreground" aria-hidden="true" />
              {item.kind === 'thread' ? (
                <button
                  type="button"
                  className="min-w-0 truncate py-1.5 pl-1.5 pr-1 hover:underline"
                  aria-label={`Open ${item.label}`}
                  disabled={!openThread}
                  onClick={() =>
                    openThread?.({
                      ...(item.runtimeIdentity ? { runtimeIdentity: item.runtimeIdentity } : {}),
                      runtimeId:
                        !item.runtimeId || item.runtimeId === 'local'
                          ? activeRuntimeId
                          : item.runtimeId,
                      threadId: item.target,
                      title: item.label,
                      parent: {
                        runtimeId: activeRuntimeId,
                        threadId: taskId,
                        title:
                          workspaceRef.current.workspace.tasks.find((task) => task.id === taskId)
                            ?.title ?? 'Parent thread',
                      },
                    })
                  }
                >
                  {item.project} · {item.label}
                </button>
              ) : (
                <a
                  href={item.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-w-0 truncate py-1.5 pl-1.5 pr-1 hover:underline"
                  onClick={(event) => {
                    event.preventDefault()
                    if (item.kind === 'pipeline')
                      navigate({
                        viewId: 'pipelines',
                        entityId: encodeWorkTarget({
                          runtimeId: activeRuntimeId ?? undefined,
                          repositoryId: item.repositoryId,
                          id: item.target,
                          url: item.url,
                        }),
                      })
                    else if (!openPull(item.url)) {
                      if (openExternalLink) void openExternalLink(item.url)
                      else window.open(item.url, '_blank', 'noopener,noreferrer')
                    }
                  }}
                >
                  {item.project} · {item.label}
                </a>
              )}
              {panel && !item.pausedReason && (
                <span className="pr-1 text-micro text-muted-foreground">
                  {item.heldUntil
                    ? `Held for usage limit · resumes ${new Date(item.heldUntil).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}`
                    : item.status.replaceAll('_', ' ')}
                </span>
              )}
              {item.pausedReason && (
                <span className="px-1 text-muted-foreground">{uiText('Paused')}</span>
              )}
              {item.error && (
                <span className="max-w-full truncate text-destructive" role="status">
                  {item.error}
                </span>
              )}
              <Button
                size="sm"
                variant="ghost"
                aria-label={`Stop watching ${item.label}`}
                disabled={!connected || busy}
                className="h-7 w-7 rounded-full p-0"
                onClick={() => {
                  setConfirmation({
                    kind: item.kind,
                    ...(item.runtimeId ? { runtimeId: item.runtimeId } : {}),
                    repositoryId: item.repositoryId,
                    target: item.target,
                  })
                }}
              >
                <X size={12} />
              </Button>
            </div>
          ))}
        </div>
        {panel && related.length > 0 && (
          <h3 className="mb-2 mt-3 text-micro font-medium text-muted-foreground">
            Related links · Not watched
          </h3>
        )}
        <div className={panel ? 'flex flex-wrap gap-2' : 'contents'}>
          {related.map((item) => (
            <a
              key={item.url}
              href={item.url}
              target="_blank"
              rel="noopener noreferrer"
              className="max-w-full truncate rounded-full bg-control-bg/75 px-3 py-1.5 transition-colors hover:bg-control-hover hover:underline"
              title={`${item.project} · ${item.label}`}
              onClick={
                openExternalLink || openPullLink
                  ? (event) => {
                      event.preventDefault()
                      openRelated(item.url)
                    }
                  : undefined
              }
            >
              {panel && <Link2 size={12} className="mr-1 inline" aria-hidden="true" />}
              {item.project} · {item.label}
            </a>
          ))}
        </div>
      </div>
      <Dialog
        open={!!confirmation}
        onOpenChange={(open) => {
          if (!open && !busy) setConfirmation(undefined)
        }}
      >
        <DialogContent className="flex max-h-[85dvh] flex-col overflow-hidden">
          <DialogHeader className="shrink-0">
            <DialogTitle>Stop watching?</DialogTitle>
          </DialogHeader>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain">
            <DialogDescription>
              Updates for this item will stop arriving in this thread.
            </DialogDescription>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
          </div>
          <div className="flex shrink-0 justify-end gap-2">
            <Button variant="ghost" disabled={busy} onClick={() => setConfirmation(undefined)}>
              Keep watching
            </Button>
            <Button
              disabled={!connected || busy}
              onClick={() => {
                const unlink = confirmation
                if (unlink) {
                  setConfirmation(undefined)
                  void refresh(unlink)
                }
              }}
            >
              Stop watching
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </section>
  )
}
