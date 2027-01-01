import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  watchMessage,
  watchMessagePreview,
  messageSourceFor,
  messageSourceLabel,
  canSendQueuedImmediately,
  deliveryOrderLabel,
  queuedMessageVersion,
  randomUUID,
  turnSettingsBadge,
  harnessIconData,
  harnessIconProvider,
  type PendingMessage,
  queuedTurnPreview,
  resolveTaskAgent,
} from '@dovo/protocol'
import { WatchMessageCard } from './watch-message'
import { MessageSource } from './message-source'
import { useQueueEdit } from '../composer/queue-edit'
import { useEffect, useRef, type DragEvent } from 'react'
import { useApplicationState } from '@dovo/studio-core/state'
import {
  Trash2,
  Ellipsis,
  Eye,
  Clock3,
  Copy,
  CornerUpRight,
  GripVertical,
  ListOrdered,
  Pencil,
  Pause,
  Play,
  Send,
  Undo2,
  X,
  ArrowUp,
  ArrowDown,
} from 'lucide-react'
import {
  applyQueueOrderOverlay,
  responses,
  type Task,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import { useSelectedWorkspace } from '../../workspace-selector'
import {
  Button,
  Dialog,
  DialogContent,
  DialogTitle,
  DropdownMenu,
  IconButton,
  MenuContent,
  MenuItem,
  MenuSeparator,
  Queue,
  QueueSectionTrigger,
  QueueList,
  QueueItem,
  QueueItemContent,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@dovo/studio-ui'
const rowActionClass =
  'opacity-0 transition-opacity group-hover/queue-row:opacity-100 group-focus-within/queue-row:opacity-100 [@media(hover:none)]:opacity-100'
/** The position gives way to the drag handle while a row is in use. */
const handleHides =
  'transition-opacity group-hover/queue-row:opacity-0 group-focus-within/queue-row:opacity-0'

export function QueuedTurnSettings({
  computerName,
  preview,
  queueAccessReviewSupported = true,
}: {
  computerName?: string
  preview: ReturnType<typeof queuedTurnPreview>
  queueAccessReviewSupported?: boolean
}) {
  const uiText = useInterfaceText()
  // Narrow rows cut the end of this line, so what the turn may do comes first.
  const settings = [uiText(preview.access), preview.settings, computerName]
    .filter(Boolean)
    .join(' · ')
  return (
    <div className="min-w-0 text-micro text-muted-foreground">
      <Tooltip>
        <TooltipTrigger asChild>
          <p className="truncate">{settings}</p>
        </TooltipTrigger>
        <TooltipContent>{settings}</TooltipContent>
      </Tooltip>
      {preview.previousAccess && queueAccessReviewSupported && (
        <p role="status" className="text-status-warning">
          {uiText('Queued with {before} access. Resume it to run with {after} access.', {
            before: uiText(preview.previousAccess),
            after: uiText(preview.access),
          })}
        </p>
      )}
    </div>
  )
}

export function MessageQueue({
  task,
  pending,
  onSteer,
  onRetryPending,
  embedded = false,
}: {
  task: Task
  embedded?: boolean
  pending?: readonly PendingMessage[] | null
  onSteer?: () => void
  onRetryPending?: (message: PendingMessage) => void
}) {
  const uiText = useInterfaceText()

  const {
    request,
    connected,
    taskQueue,
    acpInstallations,
    queueSendNowSupported,
    promptQueueStagingSupported,
    queueRestorePlanSupported,
    queueAccessReviewSupported,
    agents,
    computerName,
  } = useSelectedWorkspace((store: WorkspaceContextValue) => ({
    request: store.request,
    connected: store.connected,
    taskQueue: store.workspace.tasks.find((item) => item.id === task.id)?.queue,
    acpInstallations: store.snapshot?.acpInstallations,
    queueSendNowSupported: store.snapshot?.queueSendNowSupported === true,
    promptQueueStagingSupported: store.snapshot?.promptQueueStagingSupported === true,
    queueRestorePlanSupported: store.snapshot?.queueRestorePlanSupported === true,
    queueAccessReviewSupported: store.snapshot?.queueAccessReviewSupported === true,
    agents: store.workspace.agents,
    computerName: store.snapshot?.runtimeHost?.trim(),
  }))
  const threadAgent = resolveTaskAgent(task, agents)
  const [error, setError] = useApplicationState(''),
    [busy, setBusy] = useApplicationState(false)
  const [selectedId, setSelectedId] = useApplicationState<string | null>(null)
  const selected = task.queue?.find((message) => message.id === selectedId)
  const selectedWatch = selected ? watchMessage(selected) : null
  const actionLock = useRef(false)
  const awaitingOrder = useRef<{
    order: string
    ids: string[]
    action: string
    acknowledged: boolean
    expectedOrder?: string
    duplicateMessageId?: string
    recovered?: boolean
  } | null>(null)
  const [overlay, setOverlay] = useApplicationState<{
    order: string
    fingerprint: string
    ids: string[]
  } | null>(null)
  const [highlightedId, setHighlightedId] = useApplicationState<string | null>(null)
  const [confirmationReleased, setConfirmationReleased] = useApplicationState(false)
  const [acknowledged, setAcknowledged] = useApplicationState(false)
  const highlightedRow = useRef<HTMLLIElement | null>(null)
  const pendingHighlight = useRef<string | null>(null)
  const editor = useQueueEdit()
  const queue = task.queue ?? []
  const authoritativeQueue = taskQueue ?? []
  const pausedHead = authoritativeQueue[0]?.paused ? authoritativeQueue[0] : undefined
  const [dragging, setDragging] = useApplicationState<{ taskId: string; messageId: string } | null>(
    null,
  )
  const [dropTarget, setDropTarget] = useApplicationState<{
    messageId: string
    edge: 'before' | 'after'
  } | null>(null)
  const pendingIds = new Set(pending?.map((item) => item.message.id))
  const confirmed = queue.filter((message) => !pendingIds.has(message.id))
  const order = JSON.stringify(authoritativeQueue.map((message) => message.id))
  const fingerprint = JSON.stringify(
    authoritativeQueue.map((message) => [message.id, !!message.steering, !!message.paused]),
  )
  const showOverlay =
    overlay &&
    overlay.order === order &&
    overlay.fingerprint === fingerprint &&
    JSON.stringify(queue.map((message) => message.id)) === order
  const displayQueue = showOverlay ? applyQueueOrderOverlay(queue, overlay.ids) : queue
  const firstPaused = displayQueue.findIndex((message) => message.paused)
  const currentOrder = useRef(order)
  currentOrder.current = order
  const currentIds = useRef(authoritativeQueue.map((message) => message.id))
  currentIds.current = authoritativeQueue.map((message) => message.id)
  const finishHandoff = () => {
    const waiting = awaitingOrder.current
    if (!waiting || !waiting.acknowledged) return
    if (
      !waiting.recovered &&
      waiting.expectedOrder !== undefined &&
      waiting.expectedOrder !== currentOrder.current &&
      waiting.order === currentOrder.current
    )
      return
    if (waiting.action === 'duplicate') {
      const added = currentIds.current.filter((id) => !waiting.ids.includes(id))
      const duplicate = waiting.duplicateMessageId
      if (duplicate && currentIds.current.includes(duplicate)) setHighlightedId(duplicate)
      else if (duplicate) pendingHighlight.current = duplicate
      else if (added.length === 1) setHighlightedId(added[0])
    }
    awaitingOrder.current = null
    setAcknowledged(false)
    setConfirmationReleased(false)
    setOverlay(null)
    if (!confirmationReleased) {
      actionLock.current = false
      setBusy(false)
    }
  }
  useEffect(() => {
    if (overlay && (overlay.order !== order || overlay.fingerprint !== fingerprint))
      setOverlay(null)
    finishHandoff()
    if (pendingHighlight.current && currentIds.current.includes(pendingHighlight.current)) {
      setHighlightedId(pendingHighlight.current)
      pendingHighlight.current = null
    }
  }, [order, fingerprint])
  useEffect(() => {
    if (!highlightedId || !highlightedRow.current) return
    highlightedRow.current.scrollIntoView({ block: 'nearest' })
    const timeout = window.setTimeout(() => setHighlightedId(null), 4000)
    return () => window.clearTimeout(timeout)
  }, [highlightedId, order, setHighlightedId])
  const canMove = (id: string) =>
    connected &&
    !busy &&
    !confirmationReleased &&
    JSON.stringify(queue.map((message) => message.id)) === order &&
    !queue.some((message) => message.steering || pendingIds.has(message.id)) &&
    !task.archived &&
    !task.archivedAt &&
    confirmed.length > 1 &&
    confirmed.some((message) => message.id === id && !message.steering)
  const draggingHere = dragging?.taskId === task.id && canMove(dragging.messageId)
  const clearDrag = () => {
    setDragging(null)
    setDropTarget(null)
  }
  const edgeAt = (event: DragEvent<HTMLLIElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    return event.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
  }
  const queuedPending = pending?.find((item) => item.destination === 'queue')
  const failedQueuedPending = pending?.find(
    (item) => item.destination === 'queue' && item.state === 'failed',
  )
  const retryFailedQueued = (item: PendingMessage) => {
    if (onRetryPending) {
      onRetryPending(item)
      return
    }
    if (!connected || busy) return
    setError('')
    setBusy(true)
    void request(
      '/api/tasks/message',
      {
        id: task.id,
        messageId: item.message.id,
        text: item.message.text,
        attachmentIds: item.message.attachments?.map((file) => file.id) ?? [],
        ...(item.message.plan ? { plan: true } : {}),
      },
      responses.ok,
    )
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
      .finally(() => setBusy(false))
  }
  const startBlocked = !!queuedPending && (!!pausedHead || !!task.queuePaused)
  const act = async (
    action: string,
    messageId?: string,
    edit?: { beforeMessageId?: string | null },
  ) => {
    if (
      actionLock.current ||
      (confirmationReleased && (action === 'move' || action === 'duplicate'))
    )
      return
    if (
      action === 'move' &&
      (!messageId ||
        !canMove(messageId) ||
        (edit?.beforeMessageId && !canMove(edit.beforeMessageId)))
    )
      return
    const immediate =
      action === 'send-now' ? queue.find((item) => item.id === messageId) : undefined
    if (
      action === 'send-now' &&
      (!immediate || !queueSendNowSupported || !canSendQueuedImmediately(task, immediate))
    )
      return
    actionLock.current = true
    if (action === 'steer' || immediate) onSteer?.()
    const waitsForOrder = action === 'move' || action === 'duplicate'
    if (action === 'move' && messageId) {
      const ids = confirmed.map((message) => message.id).filter((id) => id !== messageId)
      const target = edit?.beforeMessageId ? ids.indexOf(edit.beforeMessageId) : ids.length
      if (target < 0) {
        actionLock.current = false
        return
      }
      ids.splice(target, 0, messageId)
      if (JSON.stringify(ids) === order) {
        actionLock.current = false
        return
      }
      setOverlay({ order, fingerprint, ids })
    }
    if (waitsForOrder)
      awaitingOrder.current = { order, ids: currentIds.current, action, acknowledged: false }
    const duplicateMessageId = action === 'duplicate' ? randomUUID() : undefined
    setBusy(true)
    setError('')
    try {
      const result = await request(
        '/api/tasks/queue',
        {
          id: task.id,
          action,
          runId: action === 'steer' || immediate ? task.activeRunId : undefined,
          ...(immediate ? { expectedVersion: queuedMessageVersion(immediate) } : {}),
          messageId,
          duplicateMessageId,
          beforeMessageId: edit?.beforeMessageId,
          ...(action === 'move' && promptQueueStagingSupported
            ? { expectedMessageIds: authoritativeQueue.map((message) => message.id) }
            : {}),
          // The runtime refuses the restore if another client changed either Plan value.
          ...(action === 'restore' && queueRestorePlanSupported
            ? {
                expectedPlan: !!queue.find((message) => message.id === messageId)?.plan,
                expectedDraftPlan: task.draftPlan === true,
              }
            : {}),
        },
        responses.queueAction,
      )
      if (waitsForOrder && awaitingOrder.current) {
        awaitingOrder.current.acknowledged = true
        awaitingOrder.current.expectedOrder = result.queueMessageIds
          ? JSON.stringify(result.queueMessageIds)
          : undefined
        awaitingOrder.current.duplicateMessageId = result.duplicateMessageId
        awaitingOrder.current.recovered = result.recovered
        setAcknowledged(true)
        finishHandoff()
      }
    } catch (e) {
      if (waitsForOrder) {
        awaitingOrder.current = null
        setAcknowledged(false)
        setOverlay(null)
      }
      setError(String(e))
    } finally {
      if (!awaitingOrder.current || confirmationReleased) {
        actionLock.current = false
        setBusy(false)
      }
    }
  }
  if (!queue.length) return null
  return (
    <div
      className={
        embedded
          ? '@container text-control'
          : '@container relative mx-auto -mb-3 w-[calc(100%-24px)] max-w-[calc(var(--chat-max)-1.5rem)] text-xs'
      }
      aria-label="Queued follow-ups"
    >
      <div
        className={
          embedded
            ? 'flex min-h-8 flex-wrap items-center gap-2 border-b border-border/40 pl-3 pr-1.75'
            : 'flex min-h-8 flex-wrap items-center gap-2 border-b border-border/40 px-3 py-1.5'
        }
      >
        {embedded && (
          <ListOrdered aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
        )}
        <span className="mr-auto text-muted-foreground">
          {task.queuePaused || queue[0]?.paused ? uiText('Paused') : uiText('Runs after this turn')}
        </span>
        {awaitingOrder.current && (
          <span role="status">
            {confirmationReleased
              ? 'Queue update not yet confirmed; reordering is unavailable.'
              : 'Waiting for confirmation…'}
          </span>
        )}
        {highlightedId && <span role="status">Message duplicated</span>}
        {busy && acknowledged && (
          <button
            type="button"
            className="rounded px-2 py-1 hover:bg-accent"
            onClick={() => {
              setOverlay(null)
              setConfirmationReleased(true)
              actionLock.current = false
              setBusy(false)
            }}
          >
            Stop waiting
          </button>
        )}
        <IconButton
          label={
            pausedHead ? 'Resume first prompt' : task.queuePaused ? 'Run queue' : 'Pause queue'
          }
          variant={pausedHead || task.queuePaused ? 'secondary' : 'ghost'}
          className={`shrink-0 rounded-md ${embedded ? 'size-6 text-muted-foreground' : 'size-7'}`}
          disabled={
            !connected ||
            busy ||
            !!task.archived ||
            !!task.archivedAt ||
            !!pausedHead?.steering ||
            startBlocked
          }
          title={
            startBlocked
              ? 'Wait for queued prompts to be confirmed before running the queue.'
              : undefined
          }
          onClick={() =>
            void act(
              pausedHead ? 'resume-message' : task.queuePaused ? 'resume' : 'pause',
              pausedHead?.id,
            )
          }
        >
          {pausedHead || task.queuePaused ? <Play size={14} /> : <Pause size={14} />}
        </IconButton>
      </div>
      <Queue
        embedded={embedded}
        className={
          embedded
            ? 'rounded-none border-0 bg-transparent p-0 shadow-none'
            : 'rounded-b-none rounded-t-xl border-b-0 bg-muted/15 p-0 pb-3 shadow-none'
        }
      >
        {!embedded && (
          <QueueSectionTrigger className="min-h-7 rounded-b-none rounded-t-xl bg-transparent px-2 py-1 text-micro font-normal">
            <span className="shrink-0">
              {queue.length} queued ·{' '}
              {queuedPending
                ? queuedPending.state === 'failed'
                  ? 'Send failed'
                  : queuedPending.state === 'saved'
                    ? 'Saved for reconnect'
                    : queuedPending.state === 'accepted'
                      ? 'Accepted'
                      : uiText('Sending…')
                : task.queuePaused || queue[0]?.paused
                  ? uiText('Paused')
                  : 'Runs after this turn'}
            </span>
            <span className="min-w-0 flex-1 truncate text-left text-muted-foreground">
              {(queue[0] && watchMessagePreview(queue[0])) ||
                queue[0]?.attachments?.map((file) => file.name).join(', ')}
            </span>
          </QueueSectionTrigger>
        )}
        {failedQueuedPending && (
          <div className="flex items-center justify-between gap-2 border-b border-destructive/20 bg-destructive/5 px-2.5 py-1.5 text-xs">
            <span className="min-w-0 truncate text-destructive">
              Queued message failed to send.
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!connected || busy}
              onClick={() => retryFailedQueued(failedQueuedPending)}
            >
              Retry send
            </Button>
          </div>
        )}
        <QueueList
          className={
            embedded
              ? 'mt-0 max-h-none overflow-visible [scrollbar-gutter:auto]'
              : 'mt-0 max-h-40 [scrollbar-gutter:auto]'
          }
          onDragLeave={(event) => {
            if (
              !event.currentTarget.contains(
                event.relatedTarget instanceof Node ? event.relatedTarget : null,
              )
            )
              setDropTarget(null)
          }}
        >
          {displayQueue.map((message, index) => {
            const source = messageSourceFor(message)
            const preview =
              threadAgent && queuedTurnPreview(threadAgent, message, queue, acpInstallations)
            const messagePaused = !!message.paused
            const paused = !!(message.paused || task.queuePaused)
            const disabled =
              !connected ||
              busy ||
              !!task.archived ||
              !!task.archivedAt ||
              !!message.steering ||
              pendingIds.has(message.id)
            const restoreDisabled = disabled || !!editor?.editingId
            const editDisabled = restoreDisabled || !editor
            const sendDisabled =
              restoreDisabled ||
              (!queueSendNowSupported && task.status !== 'running') ||
              !canSendQueuedImmediately(task, message)
            const sendNow = () => void act(queueSendNowSupported ? 'send-now' : 'steer', message.id)
            const editMessage = () => editor?.begin(message)
            const restoreMessage = () => void act('restore', message.id)
            const removeMessage = () => void act('remove', message.id)
            const reorderIndex = confirmed.findIndex((item) => item.id === message.id)
            const immediateLabel = `Send queued message ${index + 1} immediately`
            const sendWhenIdle = queueSendNowSupported && task.status !== 'running'
            const steerHint = message.plan
              ? 'Plan-mode messages run as their own read-only turn'
              : message.turnSettings
                ? 'Edit this message to use thread defaults before steering'
                : index
                  ? deliveryOrderLabel('steer', { running: true, queueCount: index })
                  : undefined
            const blockedBy = firstPaused >= 0 && firstPaused < index ? firstPaused + 1 : undefined
            const state = [
              paused ? 'Paused' : '',
              blockedBy ? `Waiting behind paused message ${blockedBy}` : '',
            ]
              .filter(Boolean)
              .join(' · ')
            return (
              <QueueItem
                key={message.id}
                ref={message.id === highlightedId ? highlightedRow : undefined}
                aria-label={`Queued message ${index + 1} of ${queue.length}, ${message.steering ? 'being delivered' : 'not sent'}`}
                className={[
                  'group/queue-row relative min-h-8 min-w-0 gap-2 rounded-none py-0.5 pl-3 pr-1.75 focus-within:bg-muted [@media(hover:none)]:flex-wrap [&:not(:last-child)]:border-b [&:not(:last-child)]:border-border/30',
                  message.id === highlightedId
                    ? 'bg-primary/15 ring-1 ring-inset ring-primary'
                    : '',
                  draggingHere && dragging.messageId === message.id ? 'opacity-40' : '',
                  draggingHere && dropTarget?.messageId === message.id
                    ? dropTarget.edge === 'before'
                      ? 'before:pointer-events-none before:absolute before:inset-x-2 before:top-0 before:border-t-2 before:border-primary'
                      : 'after:pointer-events-none after:absolute after:inset-x-2 after:bottom-0 after:border-b-2 after:border-primary'
                    : '',
                ].join(' ')}
                onDragOver={(event) => {
                  if (!draggingHere) return
                  if (!canMove(message.id) || dragging.messageId === message.id) {
                    setDropTarget(null)
                    return
                  }
                  event.preventDefault()
                  event.dataTransfer.dropEffect = 'move'
                  setDropTarget({ messageId: message.id, edge: edgeAt(event) })
                }}
                onDrop={(event) => {
                  if (!draggingHere) return
                  event.preventDefault()
                  event.stopPropagation()
                  const source = confirmed.findIndex((item) => item.id === dragging.messageId)
                  const target = confirmed.findIndex((item) => item.id === message.id)
                  const edge = edgeAt(event)
                  clearDrag()
                  if (target < 0 || source === target || !canMove(message.id)) return
                  const beforeMessageId =
                    edge === 'before' ? message.id : (confirmed[target + 1]?.id ?? null)
                  if (
                    beforeMessageId === dragging.messageId ||
                    beforeMessageId === (confirmed[source + 1]?.id ?? null)
                  )
                    return
                  void act('move', dragging.messageId, { beforeMessageId })
                }}
              >
                {/* One column for the position, its state and the handle, so every text starts level. */}
                <span className="relative flex size-3.5 shrink-0 items-center justify-center">
                  {state ? (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span
                          className={`flex items-center justify-center text-micro tabular-nums text-muted-foreground ${queue.length > 1 ? handleHides : ''}`}
                          role="img"
                          aria-label={state}
                        >
                          {paused ? (
                            <Pause size={11} className="text-status-warning" />
                          ) : blockedBy ? (
                            <Clock3 size={11} />
                          ) : (
                            index + 1
                          )}
                        </span>
                      </TooltipTrigger>
                      <TooltipContent>{state}</TooltipContent>
                    </Tooltip>
                  ) : (
                    <span
                      className={`flex items-center justify-center text-micro tabular-nums text-muted-foreground ${queue.length > 1 ? handleHides : ''} ${queue.length > 1 ? '[@media(hover:none)]:opacity-0' : ''}`}
                      aria-hidden="true"
                    >
                      {paused ? (
                        <Pause size={11} className="text-status-warning" />
                      ) : blockedBy ? (
                        <Clock3 size={11} />
                      ) : (
                        index + 1
                      )}
                    </span>
                  )}
                  {queue.length > 1 && (
                    <IconButton
                      type="button"
                      label={`Drag queued message ${index + 1} to reorder`}
                      className={`absolute -inset-0.75 size-5 cursor-grab text-muted-foreground opacity-0 transition-opacity active:cursor-grabbing group-hover/queue-row:opacity-100 group-focus-within/queue-row:opacity-100 ${state ? '' : '[@media(hover:none)]:opacity-100'}`}
                      disabled={!canMove(message.id)}
                      draggable={canMove(message.id)}
                      onDragStart={(event) => {
                        if (!canMove(message.id)) {
                          event.preventDefault()
                          return
                        }
                        event.dataTransfer.effectAllowed = 'move'
                        event.dataTransfer.setData('application/x-dovo-queued-message', message.id)
                        event.dataTransfer.setDragImage(
                          event.currentTarget.closest('li') ?? event.currentTarget,
                          12,
                          12,
                        )
                        setDragging({ taskId: task.id, messageId: message.id })
                      }}
                      aria-keyshortcuts="ArrowUp ArrowDown"
                      onKeyDown={(event) => {
                        const source = confirmed.findIndex((item) => item.id === message.id)
                        if (!canMove(message.id)) return
                        if (
                          event.key === 'ArrowUp' &&
                          source > 0 &&
                          canMove(confirmed[source - 1].id)
                        ) {
                          event.preventDefault()
                          void act('move', message.id, {
                            beforeMessageId: confirmed[source - 1].id,
                          })
                        }
                        if (
                          event.key === 'ArrowDown' &&
                          source < confirmed.length - 1 &&
                          canMove(confirmed[source + 1].id)
                        ) {
                          event.preventDefault()
                          void act('move', message.id, {
                            beforeMessageId: confirmed[source + 2]?.id ?? null,
                          })
                        }
                      }}
                      onDragEnd={clearDrag}
                    >
                      <GripVertical size={12} />
                    </IconButton>
                  )}
                </span>
                <div data-queue-summary="" className="flex min-w-24 flex-1 flex-col gap-0.5">
                  {source && source.kind !== 'user' && (
                    <div className="flex min-w-0 [&>*]:font-medium [&>*]:text-foreground">
                      <MessageSource
                        source={source}
                        className="min-w-0 truncate text-left text-xs text-muted-foreground hover:underline disabled:no-underline"
                      >
                        {messageSourceLabel(source)}
                      </MessageSource>
                    </div>
                  )}
                  <div className="flex min-w-0 items-center gap-1">
                    {(() => {
                      const previewText =
                        watchMessagePreview(message) ||
                        message.attachments?.map((file) => file.name).join(', ')
                      return (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <QueueItemContent data-queue-preview="">{previewText}</QueueItemContent>
                          </TooltipTrigger>
                          {previewText && <TooltipContent>{previewText}</TooltipContent>}
                        </Tooltip>
                      )
                    })()}
                    {message.text && !!message.attachments?.length && (
                      <span className="shrink-0 text-muted-foreground">
                        · {message.attachments.length}{' '}
                        {message.attachments.length === 1 ? 'file' : 'files'}
                      </span>
                    )}
                  </div>
                  {preview && (
                    <QueuedTurnSettings
                      computerName={computerName}
                      preview={preview}
                      queueAccessReviewSupported={queueAccessReviewSupported}
                    />
                  )}
                </div>
                {message.plan && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span className="shrink-0 rounded-full bg-primary/15 px-1.5 py-0.5 text-micro font-medium text-primary">
                        Plan
                      </span>
                    </TooltipTrigger>
                    <TooltipContent>Runs read-only and replies with a plan</TooltipContent>
                  </Tooltip>
                )}
                {message.turnSettings &&
                  (() => {
                    const badge = turnSettingsBadge(message.turnSettings, acpInstallations)
                    const iconKey = badge.harness
                      ? harnessIconProvider(badge.harness)
                      : badge.iconProvider
                    const iconData = harnessIconData[iconKey] ?? harnessIconData.acp
                    return (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <span
                            className="inline-flex max-w-44 min-w-0 shrink items-center gap-1 rounded-full border border-border/60 bg-background/60 px-2 py-0.5 text-micro font-medium text-foreground/85"
                            aria-label={`Custom turn settings: ${badge.fullLabel}`}
                          >
                            <svg
                              aria-hidden="true"
                              data-harness={iconKey}
                              data-harness-icon={iconKey}
                              viewBox={iconData.viewBox}
                              className="size-3 shrink-0"
                              fill={iconData.fill ?? 'currentColor'}
                            >
                              {iconData.paths.map((path) => (
                                <path key={path.d} d={path.d} opacity={path.opacity} />
                              ))}
                            </svg>
                            <span className="truncate">{badge.pillLabel}</span>
                          </span>
                        </TooltipTrigger>
                        <TooltipContent>{badge.fullLabel}</TooltipContent>
                      </Tooltip>
                    )
                  })()}
                {(() => {
                  const pendingItem = pending?.find((item) => item.message.id === message.id)
                  if (!pendingItem) return null
                  const pendingLabel =
                    pendingItem.state === 'failed'
                      ? 'Retry from composer'
                      : 'Waiting for confirmation'
                  return (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span
                          role="status"
                          className="max-w-[30%] shrink truncate text-muted-foreground"
                        >
                          {pendingLabel}
                        </span>
                      </TooltipTrigger>
                      <TooltipContent>{pendingLabel}</TooltipContent>
                    </Tooltip>
                  )
                })()}
                <div
                  data-queue-actions
                  className={`pointer-events-none z-10 flex shrink-0 flex-wrap justify-end items-center gap-0.5 rounded-md p-0.5 group-hover/queue-row:pointer-events-auto group-focus-within/queue-row:pointer-events-auto [@media(hover:none)]:order-last [@media(hover:none)]:basis-full [@media(hover:none)]:pointer-events-auto ${rowActionClass}`}
                >
                  <IconButton
                    label={`Edit queued message ${index + 1}`}
                    className="size-6"
                    disabled={editDisabled}
                    onClick={editMessage}
                  >
                    <Pencil size={12} />
                  </IconButton>
                  <IconButton
                    label={`Cancel queued message ${index + 1} and return it to the composer`}
                    className="size-6"
                    disabled={restoreDisabled}
                    onClick={restoreMessage}
                  >
                    <X size={12} />
                  </IconButton>
                  <DropdownMenu.Root>
                    <DropdownMenu.Trigger asChild>
                      <IconButton
                        label={`More actions for queued message ${index + 1}`}
                        className="size-6"
                        disabled={
                          busy ||
                          !!message.steering ||
                          (pendingIds.has(message.id) && !watchMessage(message))
                        }
                      >
                        <Ellipsis size={12} />
                      </IconButton>
                    </DropdownMenu.Trigger>
                    <MenuContent align="end" className="min-w-44">
                      {watchMessage(message) && (
                        <MenuItem
                          aria-label={`View queued update ${index + 1}`}
                          onSelect={() => setSelectedId(message.id)}
                        >
                          <Eye />
                          View queued update
                        </MenuItem>
                      )}
                      <MenuItem
                        aria-label={`Move queued message ${index + 1} earlier`}
                        disabled={!canMove(message.id) || reorderIndex <= 0}
                        onSelect={() =>
                          void act('move', message.id, {
                            beforeMessageId: confirmed[reorderIndex - 1]?.id,
                          })
                        }
                      >
                        <ArrowUp />
                        Move earlier
                      </MenuItem>
                      <MenuItem
                        aria-label={`Move queued message ${index + 1} later`}
                        disabled={
                          !canMove(message.id) ||
                          reorderIndex < 0 ||
                          reorderIndex >= confirmed.length - 1
                        }
                        onSelect={() =>
                          void act('move', message.id, {
                            beforeMessageId: confirmed[reorderIndex + 2]?.id ?? null,
                          })
                        }
                      >
                        <ArrowDown />
                        Move later
                      </MenuItem>
                      <MenuSeparator />
                      <MenuItem
                        aria-label={`${paused ? 'Resume' : 'Pause'} queued message ${index + 1}`}
                        disabled={disabled}
                        onSelect={() =>
                          void (messagePaused
                            ? act('resume-message', message.id)
                            : task.queuePaused
                              ? act('resume')
                              : act('pause-message', message.id))
                        }
                      >
                        {paused ? <Play /> : <Pause />}
                        {paused ? uiText('Resume') : uiText('Pause')}
                      </MenuItem>
                      <MenuItem
                        aria-label={`Edit queued message ${index + 1}`}
                        disabled={editDisabled}
                        onSelect={editMessage}
                      >
                        <Pencil />
                        {uiText('Edit')}
                      </MenuItem>
                      <MenuItem
                        aria-label={`Duplicate queued message ${index + 1}`}
                        disabled={disabled || confirmationReleased || queue.length >= 50}
                        onSelect={() => void act('duplicate', message.id)}
                      >
                        <Copy />
                        Duplicate
                      </MenuItem>
                      <MenuItem
                        aria-label={
                          queueSendNowSupported ? immediateLabel : `Steer with message ${index + 1}`
                        }
                        disabled={sendDisabled}
                        onSelect={sendNow}
                        title={
                          sendWhenIdle
                            ? 'Run only this message and leave the queue paused'
                            : (steerHint ?? 'Steer the current turn')
                        }
                      >
                        {sendWhenIdle ? <Send /> : <CornerUpRight />}
                        {queueSendNowSupported ? 'Send immediately' : 'Steer now'}
                      </MenuItem>
                      <MenuSeparator />
                      <MenuItem
                        aria-label={`Remove queued message ${index + 1}`}
                        disabled={disabled}
                        onSelect={removeMessage}
                      >
                        <Trash2 />
                        {uiText('Remove')}
                      </MenuItem>
                      <MenuItem
                        aria-label={`Return message ${index + 1} to composer`}
                        disabled={restoreDisabled}
                        onSelect={restoreMessage}
                      >
                        <Undo2 />
                        Return to composer
                      </MenuItem>
                    </MenuContent>
                  </DropdownMenu.Root>
                </div>
                <IconButton
                  label={`Remove queued message ${index + 1}`}
                  className="size-6 shrink-0"
                  disabled={disabled}
                  onClick={removeMessage}
                >
                  <Trash2 size={12} />
                </IconButton>
                <IconButton
                  label={sendWhenIdle ? immediateLabel : `Steer with queued message ${index + 1}`}
                  title={sendWhenIdle ? 'Send immediately and leave the rest paused' : steerHint}
                  className="size-6 shrink-0"
                  disabled={sendDisabled}
                  onClick={sendNow}
                >
                  {sendWhenIdle ? <Send size={12} /> : <CornerUpRight size={12} />}
                </IconButton>
              </QueueItem>
            )
          })}
        </QueueList>
        {error && (
          <p role="alert" className="px-2 py-1 text-destructive">
            {error}
          </p>
        )}
      </Queue>
      <Dialog
        open={!!selectedWatch}
        onOpenChange={(open) => {
          if (!open) setSelectedId(null)
        }}
      >
        <DialogContent className="flex max-h-[85dvh] flex-col overflow-hidden">
          <DialogTitle className="shrink-0">Queued update</DialogTitle>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            {selectedWatch && (
              <WatchMessageCard
                update={selectedWatch}
                unboundedDetails
                renderTitle={
                  selectedWatch.kind === 'thread' && selectedWatch.thread
                    ? (content) => (
                        <MessageSource
                          source={{
                            kind: 'thread',
                            runtimeId: selectedWatch.thread!.runtimeId,
                            ...(selectedWatch.thread!.runtimeIdentity
                              ? { runtimeIdentity: selectedWatch.thread!.runtimeIdentity }
                              : {}),
                            threadId: selectedWatch.thread!.threadId,
                            title: selectedWatch.title,
                            ...(selectedWatch.thread!.computerName
                              ? { computerName: selectedWatch.thread!.computerName }
                              : {}),
                          }}
                          className="group flex w-full min-w-0 items-start justify-between gap-2 text-left text-control leading-snug font-semibold text-foreground hover:text-primary disabled:cursor-default disabled:hover:text-foreground"
                        >
                          {content}
                        </MessageSource>
                      )
                    : undefined
                }
              />
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
