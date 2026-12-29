import { useState } from 'react'
import { Schema } from 'effect'
import {
  runtimeReachability,
  sideConversationDetail,
  type RuntimeOverview,
  type SideConversation,
  type Task,
} from '@dovo/protocol'
import { useStudioHost, type WorkspaceContextValue } from '@dovo/studio-core'
import { Button } from '@dovo/studio-ui'
import { useSelectedWorkspace } from '../workspace-selector'

const okSchema = Schema.Struct({ ok: Schema.Literal(true) })
const noticeClass =
  'mx-auto mb-1.5 w-full max-w-[var(--chat-max)] rounded-lg border border-border/60 bg-muted/40 px-3 py-2 text-xs'

/** A requested move that still waits. The thread stays usable until it starts. */
export function ScheduledMoveNotice({ taskId }: { taskId: string }) {
  const { move, connected, request } = useSelectedWorkspace((store: WorkspaceContextValue) => ({
    move: store.snapshot?.scheduledThreadMoves?.find((item) => item.taskId === taskId),
    connected: store.connected,
    request: store.request,
  }))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (!move) return null
  const cancel = async () => {
    setBusy(true)
    setError('')
    try {
      await request('/api/scm/project-transfer/unschedule', { id: taskId }, okSchema)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section aria-label="Scheduled move" className={`${noticeClass} flex items-start gap-3`}>
      <div role="status" className="min-w-0 flex-1 space-y-0.5">
        <p className="font-medium">Moves to {move.targetName} when this thread is idle</p>
        <p className="text-muted-foreground">
          {move.waitingFor.length
            ? `Waiting for: ${move.waitingFor.join(', ')}`
            : (move.error ?? 'Starting the move…')}
        </p>
        {error && <p className="text-destructive">{error}</p>}
      </div>
      <Button size="sm" variant="ghost" disabled={!connected || busy} onClick={() => void cancel()}>
        Cancel move
      </Button>
    </section>
  )
}

/** Whether a conversation that stayed behind can open from this device now. */
export function sideConversationAccess(
  conversation: Pick<SideConversation, 'runtimeId' | 'computerName'>,
  runtimes: readonly Pick<RuntimeOverview, 'profile' | 'snapshot' | 'connected' | 'error'>[],
): { profileId?: string; issue?: string } {
  const entry = runtimes.find(
    (runtime) =>
      (runtime.snapshot?.runtimeId ?? runtime.profile.connection.runtimeId) ===
      conversation.runtimeId,
  )
  if (!entry) return { issue: `Pair ${conversation.computerName} to open this.` }
  if (runtimeReachability(entry) !== 'online')
    return { issue: `Reconnect ${conversation.computerName} to open this.` }
  return { profileId: entry.profile.id }
}

/** Links from a moved thread to the conversations that kept their original computers. */
export function SideConversationsElsewhere({ task }: { task: Task }) {
  const host = useStudioHost()
  const runtimes = useSelectedWorkspace((store: WorkspaceContextValue) => store.runtimes)
  const conversations = task.sideConversationsElsewhere ?? []
  if (!conversations.length) return null
  const rows = conversations.map((conversation) => ({
    conversation,
    ...sideConversationAccess(conversation, runtimes),
  }))
  const unavailable = rows.filter((row) => row.issue).length
  return (
    <details className={noticeClass}>
      <summary className="cursor-pointer">
        {conversations.length} side {conversations.length === 1 ? 'conversation' : 'conversations'}{' '}
        stayed on another computer
        {unavailable > 0 &&
          ` · ${unavailable} ${unavailable === 1 ? 'needs' : 'need'} reconnection`}
      </summary>
      <ul className="space-y-1.5 pt-2">
        {rows.map(({ conversation, issue, profileId }) => (
          <li
            key={`${conversation.runtimeId}:${conversation.threadId}`}
            className="flex items-center gap-2"
          >
            <div className="min-w-0 flex-1">
              <p className="truncate">{conversation.title}</p>
              <p className="text-muted-foreground">
                {issue ?? sideConversationDetail(conversation)}
              </p>
            </div>
            <Button
              size="sm"
              variant="ghost"
              aria-label={`Open ${conversation.title}`}
              disabled={!!issue || !profileId || !host.openThread}
              onClick={() =>
                profileId &&
                void host.openThread?.({
                  runtimeId: profileId,
                  runtimeIdentity: conversation.runtimeId,
                  threadId: conversation.threadId,
                  title: conversation.title,
                })
              }
            >
              Open
            </Button>
          </li>
        ))}
      </ul>
    </details>
  )
}

/** After a move, say where each watched result went, or why it is still here. */
export function MovedWatchResults({ task }: { task: Pick<Task, 'threadWatches'> | undefined }) {
  const host = useStudioHost()
  const activeRuntimeId = useSelectedWorkspace(
    (store: WorkspaceContextValue) => store.activeRuntimeId,
  )
  const watches = task?.threadWatches?.filter((watch) => watch.movedResult) ?? []
  if (!watches.length) return null
  return (
    <ul aria-label="Watched thread results" className="space-y-1 pt-1">
      {watches.map((watch) => {
        const title = watch.snapshot?.title ?? 'Watched thread'
        const runtimeId = watch.runtimeId === 'local' ? activeRuntimeId : watch.runtimeId
        return (
          <li key={`${watch.runtimeId}:${watch.threadId}`} className="flex items-center gap-2">
            <p className="min-w-0 flex-1">
              {watch.movedResult?.state === 'delivered'
                ? `The result of “${title}” was sent to the moved thread.`
                : `“${title}” stays here: ${watch.movedResult?.reason ?? 'it could not be sent.'}`}
            </p>
            {watch.movedResult?.state === 'kept' && (
              <Button
                size="sm"
                variant="ghost"
                disabled={!host.openThread}
                onClick={() =>
                  void host.openThread?.({ runtimeId, threadId: watch.threadId, title })
                }
              >
                Open
              </Button>
            )}
          </li>
        )
      })}
    </ul>
  )
}
