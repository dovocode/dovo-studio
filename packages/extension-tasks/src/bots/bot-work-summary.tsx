import { lazy, Suspense, useState } from 'react'
import { Archive, CalendarClock, Inbox, PictureInPicture2, Users } from 'lucide-react'
import { botResultSchema, botWorkSummary, taskIsWorking, type Task } from '@dovo/protocol'
import { useStudioHost, type WorkspaceContextValue } from '@dovo/studio-core'
import { useSelectedWorkspace } from '../workspace-selector'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button, Dialog, DialogContent, DialogTitle, DialogDescription } from '@dovo/studio-ui'
import { BotHomePanel } from './bot-home'
import { BotComputerMenu } from './bot-computer-menu'
import { useBotComputerRequest } from './computer-request'
import { openMiniPlayer } from '../detail/mini-player-state'
import { LiveViewsDialog } from './live-views-dialog'

const BotViewer = lazy(async () => ({
  default: (await import('@dovo/extension-runtime/remote-desktop-viewer')).RemoteDesktopViewer,
}))
const selectBotWorkScope = (store: WorkspaceContextValue) => ({
  activeRuntimeId: store.activeRuntimeId,
  connection: store.connection,
})
export function BotWorkSummary(props: {
  onLiveView?: (kind: 'browser' | 'devices') => void
  task: Task
  onRoutines: () => void
  onWorkers: () => void
  onSettings?: () => void
}) {
  const { activeRuntimeId, connection } = useSelectedWorkspace(selectBotWorkScope)
  return (
    <BotWorkControls
      key={JSON.stringify([activeRuntimeId, connection, props.task.id])}
      {...props}
    />
  )
}
function BotWorkControls({
  onLiveView,
  task,
  onRoutines,
  onWorkers,
  onSettings,
}: {
  onLiveView?: (kind: 'browser' | 'devices') => void
  task: Task
  onRoutines: () => void
  onWorkers: () => void
  onSettings?: () => void
}) {
  const uiText = useInterfaceText()
  const host = useStudioHost()
  const {
    connected,
    request,
    runtimeId,
    activeRuntimeId,
    botItemsSupported,
    desktop,
    liveSupported,
    botConversationArchiveSupported,
    openItemsCount,
    needsYouCount,
    routinesCount,
    workersCount,
    offlineWorkers,
    running,
    review,
    failed,
  } = useSelectedWorkspace((store: WorkspaceContextValue) => {
    const snap = store.snapshot
    let openCount = 0
    let needsYou = 0
    for (const item of snap?.botItems ?? []) {
      if (item.botId !== task.id || item.status === 'done' || item.status === 'canceled') continue
      openCount++
      if (item.status === 'needs-you') needsYou++
    }
    const work = botWorkSummary(
      task,
      store.workspace.tasks,
      store.workspace.automations,
      snap?.runs ?? [],
      snap?.runtimeId,
    )
    return {
      connected: store.connected,
      runtimeId: snap?.runtimeId ?? store.activeRuntimeId,
      activeRuntimeId: store.activeRuntimeId,
      desktop: !!(task.bot?.desktop && snap?.botDesktopSupported),
      liveSupported: !!onLiveView && snap?.browserViewerControlSupported === true,
      request: store.request,
      botItemsSupported: Boolean(snap?.botItemsSupported),
      botConversationArchiveSupported: Boolean(snap?.botConversationArchiveSupported),
      openItemsCount: openCount,
      needsYouCount: needsYou,
      routinesCount: work.routines,
      workersCount: work.workers,
      offlineWorkers: work.offlineWorkers,
      running: work.running,
      review: work.review,
      failed: work.failed,
    }
  })
  const [showDesktop, setShowDesktop] = useState<'view' | 'takeover'>()
  const [showViews, setShowViews] = useState(false)
  const [computerRequest, clearComputerRequest] = useBotComputerRequest(
    task.id,
    desktop && connected,
  )
  const desktopMode =
    showDesktop ?? (computerRequest && (computerRequest.takeover ? 'takeover' : 'view'))
  const closeDesktop = () => {
    setShowDesktop(undefined)
    clearComputerRequest()
  }
  const [homeOpen, setHomeOpen] = useState(false)
  const lastMessageId = task.messages.at(-1)?.id
  const [revision, setRevision] = useState<{ revision: string; lastMessageId: string }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const routines = uiText('Routines · {value0}{value1}{value2}{value3}', {
    value0: routinesCount,
    value1: running ? ` · ${running} ${uiText('working')}` : '',
    value2: review ? ` · ${review} ${uiText('need review')}` : '',
    value3: failed ? ` · ${failed} ${uiText('failed')}` : '',
  })
  const workers = uiText('Workers · {value0} active{value1}', {
    value0: workersCount,
    value1: offlineWorkers ? ` · ${offlineWorkers} ${uiText('offline')}` : '',
  })
  const archive = uiText('Archive and start new')
  return (
    <section
      aria-label={uiText('Bot work overview')}
      className="studio-bot-work-summary flex min-w-0 items-center justify-end gap-1 text-xs"
    >
      {liveSupported && (
        <Button
          variant="outline"
          size="sm"
          disabled={!connected}
          onClick={() => setShowViews(true)}
        >
          {uiText('Live views')}
        </Button>
      )}
      {showViews && (
        <LiveViewsDialog
          task={task}
          runtimeId={runtimeId}
          request={request}
          onClose={() => setShowViews(false)}
          onOpen={(kind, takeover) => {
            setShowViews(false)
            if (kind === 'desktop') setShowDesktop(takeover ? 'takeover' : 'view')
            else onLiveView?.(kind)
          }}
        />
      )}
      {desktop && (
        <span className="inline-flex items-center">
          <Button
            variant="outline"
            size="sm"
            disabled={!connected}
            onClick={() => setShowDesktop('view')}
          >
            {uiText('Open Bot computer')}
          </Button>
          <BotComputerMenu botId={task.id} />
        </span>
      )}
      {desktop && desktopMode && (
        <Dialog open onOpenChange={(open) => !open && closeDesktop()}>
          <DialogContent className="flex max-h-[92dvh] max-w-6xl flex-col overflow-hidden">
            <DialogTitle className="shrink-0">{task.title} · Bot computer</DialogTitle>
            <DialogDescription className="shrink-0">
              Only you should complete verification. Switch to view only before closing to return
              control.
            </DialogDescription>
            <Button
              variant="outline"
              size="sm"
              className="w-fit shrink-0"
              onClick={() => {
                openMiniPlayer({
                  kind: 'desktop',
                  runtimeId: activeRuntimeId,
                  taskId: task.id,
                  title: task.title,
                })
                closeDesktop()
              }}
            >
              <PictureInPicture2 aria-hidden="true" className="size-3.5" />
              {uiText('Keep visible in mini-player')}
            </Button>
            <div className="min-h-0 flex-1 overflow-y-auto">
              <Suspense fallback={<p role="status">Connecting…</p>}>
                <BotViewer
                  key={desktopMode}
                  botId={task.id}
                  takeover={desktopMode === 'takeover'}
                />
              </Suspense>
            </div>
          </DialogContent>
        </Dialog>
      )}
      {!connected && (
        <span className="shrink-0 text-muted-foreground">{uiText('Last saved state')}</span>
      )}
      <div className="inline-flex items-center divide-x divide-border/60 overflow-hidden rounded-full border border-border/70 bg-background/50">
        {botItemsSupported && (
          <button
            type="button"
            className={
              needsYouCount > 0
                ? 'inline-flex h-7 items-center gap-1.5 bg-status-warning/15 px-2.5 text-xs font-medium text-status-warning transition-colors hover:bg-status-warning/20 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring'
                : 'inline-flex h-7 items-center gap-1.5 px-2.5 text-xs text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring'
            }
            aria-label={uiText('Bot Home')}
            title={uiText('Bot Home')}
            onClick={() => setHomeOpen(true)}
          >
            <Inbox aria-hidden="true" className="size-3.5" />
            <span
              className={
                needsYouCount > 0
                  ? 'tabular-nums font-semibold'
                  : openItemsCount > 0
                    ? 'tabular-nums font-medium text-foreground'
                    : 'tabular-nums opacity-70'
              }
            >
              {openItemsCount}
            </span>
          </button>
        )}
        <button
          type="button"
          className="inline-flex h-7 items-center gap-1.5 px-2.5 text-xs text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
          aria-label={routines}
          title={routines}
          onClick={onRoutines}
        >
          <CalendarClock
            aria-hidden="true"
            className={failed ? 'size-3.5 text-destructive' : 'size-3.5'}
          />
          <span
            data-failed={!!failed || undefined}
            className={
              failed
                ? 'tabular-nums font-semibold text-destructive'
                : routinesCount > 0
                  ? 'tabular-nums font-medium text-foreground'
                  : 'tabular-nums opacity-70'
            }
          >
            {routinesCount}
          </span>
        </button>
        <button
          type="button"
          className="inline-flex h-7 items-center gap-1.5 px-2.5 text-xs text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
          aria-label={workers}
          title={workers}
          onClick={onWorkers}
        >
          <Users aria-hidden="true" className="size-3.5" />
          <span
            className={
              workersCount > 0
                ? 'tabular-nums font-medium text-foreground'
                : 'tabular-nums opacity-70'
            }
          >
            {workersCount}
          </span>
        </button>
      </div>
      <Button
        size="icon"
        variant="ghost"
        className="size-7 rounded-full text-muted-foreground hover:text-foreground"
        aria-label={archive}
        title={archive}
        disabled={
          !connected ||
          !botConversationArchiveSupported ||
          !lastMessageId ||
          taskIsWorking(task) ||
          busy
        }
        onClick={() => {
          setError('')
          if (task.bot && lastMessageId) setRevision({ revision: task.bot.revision, lastMessageId })
        }}
      >
        <Archive aria-hidden="true" className="size-3.5" />
      </Button>
      <Dialog open={homeOpen} onOpenChange={setHomeOpen}>
        <DialogContent className="flex max-h-[82dvh] max-w-2xl flex-col overflow-hidden">
          <DialogTitle className="shrink-0">{uiText('Bot Home')}</DialogTitle>
          <DialogDescription className="shrink-0">{task.title}</DialogDescription>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <BotHomePanel
              task={task}
              onOpenSettings={
                onSettings &&
                (() => {
                  setHomeOpen(false)
                  onSettings()
                })
              }
              onOpenRoutines={() => {
                setHomeOpen(false)
                onRoutines()
              }}
              onOpenTask={(targetId) => {
                setHomeOpen(false)
                host.navigate({ viewId: 'tasks', entityId: targetId })
              }}
            />
          </div>
        </DialogContent>
      </Dialog>
      <Dialog
        open={!!revision}
        onOpenChange={(open) => {
          if (!open && !busy) setRevision(undefined)
        }}
      >
        <DialogContent className="flex max-h-[85dvh] max-w-md flex-col overflow-hidden">
          <DialogTitle className="shrink-0">{uiText('Archive and start new?')}</DialogTitle>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain">
            <DialogDescription>
              {uiText(
                'Save this conversation in Side threads and start a fresh conversation. Settings, memory, routines and your unsent draft stay.',
              )}
            </DialogDescription>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
          </div>
          <div className="flex shrink-0 justify-end gap-2">
            <Button variant="ghost" disabled={busy} onClick={() => setRevision(undefined)}>
              {uiText('Cancel')}
            </Button>
            <Button
              disabled={busy || !connected}
              onClick={() => {
                if (!revision || busy) return
                setBusy(true)
                setError('')
                void request(
                  '/api/bots/archive-conversation',
                  {
                    id: task.id,
                    expectedRevision: revision.revision,
                    expectedLastMessageId: revision.lastMessageId,
                  },
                  botResultSchema,
                )
                  .then(() => setRevision(undefined))
                  .catch((cause: unknown) =>
                    setError(cause instanceof Error ? cause.message : String(cause)),
                  )
                  .finally(() => setBusy(false))
              }}
            >
              {uiText(busy ? 'Saving…' : 'Archive and start new')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </section>
  )
}
