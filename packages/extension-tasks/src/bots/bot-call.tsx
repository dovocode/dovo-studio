import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { createBotCall } from '@dovo/client-runtime'
import {
  botCallReplies,
  desktopDictationBridge,
  randomUUID,
  resolveDefaultDictationTarget,
  resolveRuntimeDictationModel,
  responses,
  runtimeComputerName,
  type DictationRuntimeCandidate,
  type Task,
} from '@dovo/protocol'
import { useAppPreferences, useWorkspace, type WorkspaceContextValue } from '@dovo/studio-core'
import { useRuntimeDictationBridge } from '@dovo/studio-core/runtime-dictation'
import {
  BotAvatar,
  Button,
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from '@dovo/studio-ui'
import { browserBotCallAudio } from './bot-call-audio'

export function BotCall({ task, onClose }: { task: Task; onClose: () => void }) {
  const uiText = useInterfaceText()

  const { request, readRuntime, runtimes, connection, snapshot, activeRuntimeId, connected } =
    useWorkspace()
  const preferences = useAppPreferences()
  const runtimeId = snapshot?.runtimeId ?? activeRuntimeId ?? undefined
  const candidates = useMemo<DictationRuntimeCandidate[]>(() => {
    const list: DictationRuntimeCandidate[] = (runtimes ?? []).map((entry) => ({
      runtimeId:
        entry.snapshot?.runtimeId ?? entry.profile.connection.runtimeId ?? entry.profile.id,
      profileId: entry.profile.id,
      name: runtimeComputerName(entry),
      connected: entry.connected,
      runtimeDictationSupported: entry.snapshot?.runtimeDictationSupported === true,
      dictationModelSelectionSupported: entry.snapshot?.dictationModelSelectionSupported === true,
      crossRuntimeDictationSupported: entry.snapshot?.crossRuntimeDictationSupported === true,
      tinyAsrSupported: entry.snapshot?.tinyAsrSupported === true,
    }))
    if (runtimeId && !list.some((entry) => entry.runtimeId === runtimeId)) {
      list.push({
        runtimeId,
        profileId: runtimeId,
        name: runtimeComputerName({ snapshot }) || 'Current computer',
        connected: connected === true,
        runtimeDictationSupported: snapshot?.runtimeDictationSupported === true,
        dictationModelSelectionSupported: snapshot?.dictationModelSelectionSupported === true,
        crossRuntimeDictationSupported: snapshot?.crossRuntimeDictationSupported === true,
        tinyAsrSupported: snapshot?.tinyAsrSupported === true,
      })
    }
    return list
  }, [runtimes, runtimeId, snapshot, connected])
  const resolution = useMemo(
    () =>
      resolveDefaultDictationTarget({
        defaultDictationRuntimeId: preferences.defaultDictationRuntimeId,
        runtimeDictationIds: preferences.runtimeDictationIds,
        threadRuntimeId: runtimeId,
        candidates,
      }),
    [preferences.defaultDictationRuntimeId, preferences.runtimeDictationIds, runtimeId, candidates],
  )
  const remote = resolution.mode === 'runtime'
  const targetProfile =
    remote && resolution.target
      ? ((runtimes ?? []).find((entry) => entry.profile.id === resolution.target?.profileId)
          ?.profile ?? null)
      : null
  const dictationRequest = useMemo<WorkspaceContextValue['request']>(() => {
    if (remote && !resolution.sameComputer && targetProfile && readRuntime) {
      return (path, input, schema, method) =>
        readRuntime(targetProfile, path, input, schema, method)
    }
    return request
  }, [remote, resolution, targetProfile, readRuntime, request])
  const scope = JSON.stringify([
    connection?.runtimeId,
    connection?.address,
    connection?.token,
    activeRuntimeId,
    remote ? resolution.targetRuntimeId : 'local',
    task.id,
  ])
  const bridge = useRuntimeDictationBridge(
    dictationRequest,
    remote && !resolution.sameComputer ? undefined : task.id,
    scope,
    remote && resolution.target?.dictationModelSelectionSupported
      ? resolveRuntimeDictationModel(preferences.dictationModelId, {
          tinyAsrSupported: resolution.target.tinyAsrSupported === true,
        }).id
      : snapshot?.dictationModelSelectionSupported
        ? resolveRuntimeDictationModel(preferences.dictationModelId, {
            tinyAsrSupported: snapshot?.tinyAsrSupported === true,
          }).id
        : undefined,
  )
  const call = useMemo(
    () =>
      createBotCall(
        browserBotCallAudio(
          remote
            ? bridge
            : (desktopDictationBridge(
                preferences.dictationProvider,
                preferences.dictationModelId,
              ) ?? bridge),
          preferences.dictationLanguage,
          preferences.botVoicePause,
        ),
        async (messageId, text) => {
          await request(
            '/api/tasks/message',
            { id: task.id, messageId, text, preserveQueuePause: true },
            responses.ok,
          )
        },
        randomUUID,
      ),
    [
      scope,
      request,
      bridge,
      remote,
      preferences.dictationProvider,
      preferences.dictationModelId,
      preferences.dictationLanguage,
      preferences.botVoicePause,
    ],
  )
  const state = useSyncExternalStore(call.subscribe, call.getSnapshot, call.getSnapshot)
  const available =
    connected &&
    task.bot?.state === 'active' &&
    snapshot?.queuePausePreservationSupported === true &&
    !task.queuePaused &&
    !task.queue?.[0]?.paused &&
    !task.archived &&
    !task.archivedAt &&
    !task.replica
  const needsInput =
    !!snapshot?.questions.some((q) => q.taskId === task.id) ||
    !!snapshot?.approvals.some((a) => a.taskId === task.id) ||
    !!snapshot?.secureInputs?.some((q) => q.taskId === task.id)
  useEffect(() => {
    call.sync(botCallReplies(task, call.requests()), {
      available,
      needsInput,
      error: !connected
        ? 'Connection lost. Reconnect before continuing.'
        : 'Resume this Bot and its queue before calling.',
    })
  }, [call, task, available, needsInput, connected, state.phase])
  useEffect(() => {
    const hide = () => {
      if (document.hidden) call.end()
    }
    document.addEventListener('visibilitychange', hide)
    return () => {
      document.removeEventListener('visibilitychange', hide)
      call.end()
    }
  }, [call])
  const close = () => {
    call.end()
    onClose()
  }
  const label = state.muted
    ? 'Muted'
    : state.phase === 'waiting'
      ? 'Listening · Bot is working'
      : state.phase === 'needs-input'
        ? 'Review needed in chat'
        : state.phase === 'error'
          ? 'Call paused'
          : state.phase === 'idle'
            ? 'Ready to call'
            : state.phase === 'ended'
              ? 'Call ended'
              : state.phase[0].toUpperCase() + state.phase.slice(1)
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <DialogContent
        className="flex max-w-md flex-col overflow-hidden"
        data-studio-human-only="true"
      >
        <DialogTitle>Call {task.title}</DialogTitle>
        <DialogDescription>
          Uses this Bot’s conversation and permissions. Speak after a reply, or select Interrupt.
          Keep Dovo open during the call.
        </DialogDescription>
        <div className="grid justify-items-center gap-4 py-6">
          <BotAvatar avatar={task.bot?.avatar} name={task.title} className="size-24 rounded-full" />
          <p role="status" aria-live="polite" className="text-sm font-medium">
            {label}
          </p>
          <p className="text-xs text-muted-foreground">{task.bot?.role}</p>
        </div>
        <div
          className="min-h-0 flex-1 space-y-3 overflow-auto rounded-lg bg-muted/40 p-3 text-sm"
          aria-label="Call transcript"
        >
          {state.heard && (
            <p>
              <strong>You:</strong> {state.heard}
            </p>
          )}
          {state.reply && (
            <p className="whitespace-pre-wrap">
              <strong>{task.title}:</strong> {state.reply}
            </p>
          )}
          {!state.heard && !state.reply && (
            <p>
              Your messages and full replies stay in the chat. Continuous listening lets speech
              interrupt a reply. It is experimental. Use headphones if playback causes false
              interruptions.
            </p>
          )}
        </div>
        {state.error && (
          <p role="alert" className="text-sm text-destructive">
            {state.error}
          </p>
        )}
        {!snapshot?.queuePausePreservationSupported && (
          <p>Update this Bot’s computer before calling.</p>
        )}
        <div className="flex flex-wrap justify-center gap-2">
          <Button
            variant="outline"
            aria-pressed={state.continuous}
            onClick={() => call.setContinuous(!state.continuous)}
          >
            {state.continuous ? 'Continuous listening on' : 'Continuous listening off'}
          </Button>
          {state.phase === 'idle' || state.phase === 'ended' ? (
            <Button disabled={!available || needsInput} onClick={() => call.start()}>
              Start call
            </Button>
          ) : (
            <>
              <Button variant="outline" aria-pressed={state.muted} onClick={() => call.mute()}>
                {state.muted ? uiText('Unmute') : uiText('Mute')}
              </Button>
              {state.phase === 'speaking' && (
                <Button variant="outline" onClick={() => call.interrupt()}>
                  Interrupt
                </Button>
              )}
              {state.phase === 'error' && (
                <Button disabled={!available || needsInput} onClick={() => call.retry()}>
                  {state.retrySend ? 'Retry same message' : 'Resume call'}
                </Button>
              )}
            </>
          )}
          <Button variant="destructive" onClick={close}>
            End call
          </Button>
          {needsInput && (
            <Button variant="outline" onClick={close}>
              Review in chat
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
