import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { CalendarPlus } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  randomUUID,
  routineSuggestionFields,
  routineSuggestionNextRun,
  routineSuggestionResultSchema,
  routineSuggestionWords,
  type ChatMessage,
  type RoutineSuggestionFields,
} from '@dovo/protocol'
import {
  clientScopeKey,
  sameWorkspaceFields,
  useStudioHost,
  useWorkspaceSelector,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Input,
  MessageAction,
  Textarea,
} from '@dovo/studio-ui'

export function SuggestRoutine({ taskId, message }: { taskId: string; message: ChatMessage }) {
  const uiText = useInterfaceText()

  const select = useCallback(
    (value: WorkspaceContextValue) => ({
      activeRuntimeId: value.activeRuntimeId,
      connected: value.connected,
      connection: value.connection,
      request: value.request,
      routineSuggestionsSupported: value.snapshot?.routineSuggestionsSupported,
      bot: value.workspace.tasks.find((task) => task.id === taskId)?.bot,
    }),
    [taskId],
  )
  const { activeRuntimeId, connected, connection, request, routineSuggestionsSupported, bot } =
    useWorkspaceSelector(select, sameWorkspaceFields)
  const host = useStudioHost()
  const [draft, setDraft] = useState<RoutineSuggestionFields>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const id = useRef<string | undefined>(undefined)
  const scope = JSON.stringify([clientScopeKey(connection), activeRuntimeId, taskId, message.id])
  const active = useRef('')
  useEffect(() => {
    active.current = scope
    id.current = undefined
    setDraft(undefined)
    setError('')
    setBusy(false)
    return () => {
      active.current = ''
    }
  }, [scope])
  if (message.role !== 'user' || !bot || !routineSuggestionsSupported) return null
  const words = routineSuggestionWords(message)
  if (!words) return null
  const enabled = bot.state !== 'paused'
  const next = draft && routineSuggestionNextRun(draft)
  const edit = (key: keyof RoutineSuggestionFields, value: string) =>
    setDraft((current) => current && { ...current, [key]: value })
  const save = async () => {
    if (!draft || busy || !connected || !enabled || !next) return
    setError('')
    setBusy(true)
    const routeCurrent = host.taskNavigationGuard?.()
    try {
      const result = await request(
        '/api/jobs/from-message',
        {
          id: (id.current ??= randomUUID()),
          taskId,
          messageId: message.id,
          draft,
        },
        routineSuggestionResultSchema,
      )
      if (active.current !== scope) return
      setDraft(undefined)
      if (!routeCurrent || routeCurrent())
        host.navigate({
          viewId: 'jobs',
          entityId: result.id,
          ...(activeRuntimeId
            ? { automationTarget: { runtimeId: activeRuntimeId, automationId: result.id } }
            : {}),
        })
    } catch (cause) {
      if (active.current === scope) setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      if (active.current === scope) setBusy(false)
    }
  }
  return (
    <>
      <MessageAction
        label="Suggest a routine"
        disabled={!enabled}
        className="size-6 text-muted-foreground hover:text-foreground"
        onClick={() => {
          id.current = undefined
          setError('')
          setDraft(
            routineSuggestionFields(
              words,
              Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
            ),
          )
        }}
      >
        <CalendarPlus size={13} />
      </MessageAction>
      {draft && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !busy) setDraft(undefined)
          }}
        >
          <DialogContent className="flex max-h-[85dvh] flex-col overflow-hidden">
            <DialogTitle className="shrink-0">Suggest a routine</DialogTitle>
            <DialogDescription className="shrink-0">
              Review the instructions and schedule for this Bot. Saving keeps the triggers paused.
            </DialogDescription>
            <form
              className="flex min-h-0 flex-1 flex-col gap-3"
              onSubmit={(event) => {
                event.preventDefault()
                void save()
              }}
            >
              <div className="grid min-h-0 flex-1 gap-3 overflow-y-auto overscroll-contain pr-1">
                <fieldset disabled={busy} className="grid gap-3">
                  <label className="grid gap-1 text-sm">
                    {uiText('Name')}
                    <Input
                      maxLength={200}
                      value={draft.name}
                      onChange={(e) => edit('name', e.target.value)}
                    />
                  </label>
                  <label className="grid gap-1 text-sm">
                    Instructions
                    <Textarea
                      maxLength={16000}
                      value={draft.objective}
                      onChange={(e) => edit('objective', e.target.value)}
                    />
                  </label>
                  <label className="grid gap-1 text-sm">
                    Schedule (cron)
                    <Input
                      maxLength={160}
                      placeholder="0 9 * * 5"
                      value={draft.schedule}
                      onChange={(e) => edit('schedule', e.target.value)}
                    />
                  </label>
                  <label className="grid gap-1 text-sm">
                    Time zone
                    <Input
                      maxLength={100}
                      value={draft.timezone}
                      onChange={(e) => edit('timezone', e.target.value)}
                    />
                  </label>
                </fieldset>
                <p className="text-sm text-muted-foreground" role="status">
                  {next
                    ? `Next scheduled time · ${next.toLocaleString(undefined, { timeZone: draft.timezone.trim(), timeZoneName: 'short' })}`
                    : 'Enter a schedule and time zone.'}
                </p>
                {!connected && <p role="status">Reconnect to save this routine.</p>}
                {error && <p role="alert">{error}</p>}
              </div>
              <div className="flex shrink-0 justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => setDraft(undefined)}
                >
                  {uiText('Cancel')}
                </Button>
                <Button
                  type="submit"
                  disabled={
                    busy ||
                    !connected ||
                    !enabled ||
                    !draft.name.trim() ||
                    !draft.objective.trim() ||
                    !next
                  }
                >
                  Save paused routine
                </Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </>
  )
}
