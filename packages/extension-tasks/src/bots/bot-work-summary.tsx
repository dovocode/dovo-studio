import { useState } from 'react'
import { Archive, CalendarClock, Inbox, Users } from 'lucide-react'
import { botResultSchema, botWorkSummary, taskIsWorking, type Task } from '@dovo/protocol'
import { useStudioHost, useWorkspace } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button, Dialog, DialogContent, DialogTitle, DialogDescription } from '@dovo/studio-ui'
import { BotHomePanel } from './bot-home'

export function BotWorkSummary(props: {
  task: Task
  onRoutines: () => void
  onWorkers: () => void
}) {
  const { activeRuntimeId, connection } = useWorkspace()
  return (
    <BotWorkControls
      key={JSON.stringify([activeRuntimeId, connection, props.task.id])}
      {...props}
    />
  )
}
function BotWorkControls({
  task,
  onRoutines,
  onWorkers,
}: {
  task: Task
  onRoutines: () => void
  onWorkers: () => void
}) {
  const uiText = useInterfaceText()
  const host = useStudioHost()
  const { workspace, snapshot, connected, request } = useWorkspace()
  const [homeOpen, setHomeOpen] = useState(false)
  const openItems = (snapshot?.botItems ?? []).filter(
    (item) => item.botId === task.id && item.status !== 'done' && item.status !== 'canceled',
  )
  const needsYouCount = openItems.filter((item) => item.status === 'needs-you').length
  const work = botWorkSummary(
    task,
    workspace.tasks,
    workspace.automations,
    snapshot?.runs ?? [],
    snapshot?.runtimeId,
  )
  const lastMessageId = task.messages.at(-1)?.id
  const [revision, setRevision] = useState<{ revision: string; lastMessageId: string }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const routines = uiText('Routines · {value0}{value1}{value2}{value3}', {
    value0: work.routines,
    value1: work.running ? ` · ${work.running} ${uiText('working')}` : '',
    value2: work.review ? ` · ${work.review} ${uiText('need review')}` : '',
    value3: work.failed ? ` · ${work.failed} ${uiText('failed')}` : '',
  })
  const workers = uiText('Workers · {value0} active{value1}', {
    value0: work.workers,
    value1: work.offlineWorkers ? ` · ${work.offlineWorkers} ${uiText('offline')}` : '',
  })
  const archive = uiText('Archive and start new')
  return (
    <section
      aria-label={uiText('Bot work overview')}
      className="studio-bot-work-summary flex min-w-0 flex-wrap items-center justify-end gap-1 text-xs"
    >
      {!connected && (
        <span className="shrink-0 text-muted-foreground">{uiText('Last saved state')}</span>
      )}
      {snapshot?.botItemsSupported && (
        <Button
          variant={needsYouCount > 0 ? 'default' : 'outline'}
          size="sm"
          className="rounded-full"
          aria-label={uiText('Bot Home')}
          title={uiText('Bot Home')}
          onClick={() => setHomeOpen(true)}
        >
          <Inbox aria-hidden="true" className="size-3.5" />
          <span className="rounded-full bg-muted/80 px-1.5 tabular-nums text-foreground">
            {openItems.length}
          </span>
        </Button>
      )}
      <Button
        variant="outline"
        size="sm"
        className="rounded-full"
        aria-label={routines}
        title={routines}
        onClick={onRoutines}
      >
        <CalendarClock aria-hidden="true" className="size-3.5 text-muted-foreground" />
        <span
          data-failed={!!work.failed || undefined}
          className="rounded-full bg-muted px-1.5 tabular-nums data-[failed]:text-destructive"
        >
          {work.routines}
        </span>
      </Button>
      <Button
        variant="outline"
        size="sm"
        className="rounded-full"
        aria-label={workers}
        title={workers}
        onClick={onWorkers}
      >
        <Users aria-hidden="true" className="size-3.5 text-muted-foreground" />
        <span className="rounded-full bg-muted px-1.5 tabular-nums">{work.workers}</span>
      </Button>
      <Button
        size="icon"
        variant="ghost"
        aria-label={archive}
        title={archive}
        disabled={
          !connected ||
          !snapshot?.botConversationArchiveSupported ||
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
        <DialogContent className="max-h-[82vh] max-w-2xl overflow-y-auto">
          <DialogTitle>{uiText('Bot Home')}</DialogTitle>
          <DialogDescription>{task.title}</DialogDescription>
          <BotHomePanel
            task={task}
            onOpenTask={(targetId) => {
              setHomeOpen(false)
              host.navigate({ viewId: 'tasks', entityId: targetId })
            }}
          />
        </DialogContent>
      </Dialog>
      <Dialog
        open={!!revision}
        onOpenChange={(open) => {
          if (!open && !busy) setRevision(undefined)
        }}
      >
        <DialogContent className="max-w-md">
          <DialogTitle>{uiText('Archive and start new?')}</DialogTitle>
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
          <div className="flex justify-end gap-2">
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
