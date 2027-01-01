import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { BookmarkPlus, Copy, Download } from 'lucide-react'
import { createBotCall } from '@dovo/client-runtime'
import {
  botCallReplies,
  desktopDictationBridge,
  memoryEntrySchema,
  mutableStruct,
  randomUUID,
  resolveDefaultDictationTarget,
  resolveRuntimeDictationModel,
  responses,
  runtimeComputerName,
  type DictationRuntimeCandidate,
  type Task,
} from '@dovo/protocol'
import { useAppPreferences, type WorkspaceContextValue } from '@dovo/studio-core'
import { useSelectedWorkspace } from '../workspace-selector'
import { useRuntimeDictationBridge } from '@dovo/studio-core/runtime-dictation'
import {
  BotAvatar,
  Button,
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import { browserBotCallAudio } from './bot-call-audio'
import { buildCallTranscriptMemoryKey, formatCallDuration } from './bot-refinements'

export function BotCall({ task, onClose }: { task: Task; onClose: () => void }) {
  const uiText = useInterfaceText()

  const { request, readRuntime, runtimes, connection, snapshot, activeRuntimeId, connected } =
    useSelectedWorkspace((store: WorkspaceContextValue) => ({
      request: store.request,
      readRuntime: store.readRuntime,
      runtimes: store.runtimes,
      connection: store.connection,
      snapshot: store.snapshot,
      activeRuntimeId: store.activeRuntimeId,
      connected: store.connected,
    }))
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
  const [transcript, setTranscript] = useState<
    Array<{ speaker: string; text: string; at: string }>
  >([])
  const [copiedTranscript, setCopiedTranscript] = useState(false)
  const [savingMemory, setSavingMemory] = useState(false)
  const [savedMemoryNote, setSavedMemoryNote] = useState('')
  const [elapsedSeconds, setElapsedSeconds] = useState(0)
  const callStartedAtRef = useRef<number | null>(null)
  const pttActiveRef = useRef(false)
  const lastHeardRef = useRef('')
  const lastReplyRef = useRef('')
  const isCallActive = state.phase !== 'idle' && state.phase !== 'ended'
  useEffect(() => {
    if (!isCallActive) {
      callStartedAtRef.current = null
      return
    }
    if (callStartedAtRef.current === null) {
      callStartedAtRef.current = Date.now()
      setElapsedSeconds(0)
    }
    const interval = setInterval(() => {
      if (callStartedAtRef.current !== null) {
        setElapsedSeconds(Math.floor((Date.now() - callStartedAtRef.current) / 1000))
      }
    }, 1000)
    return () => clearInterval(interval)
  }, [isCallActive])
  useEffect(() => {
    if (!isCallActive) return
    const isTypingTarget = (target: EventTarget | null) => {
      const el = target as HTMLElement | null
      if (!el) return false
      const tag = el.tagName
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || isTypingTarget(event.target)) return
      if (event.key.toLowerCase() === 'm' && !event.repeat) {
        event.preventDefault()
        call.mute()
        return
      }
      if (event.code === 'Space' && !event.repeat) {
        const el = event.target as HTMLElement | null
        if (el?.tagName === 'BUTTON') return
        event.preventDefault()
        if (state.phase === 'speaking') {
          call.interrupt()
        } else if (state.muted) {
          pttActiveRef.current = true
          call.mute()
        }
      }
    }
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code === 'Space' && pttActiveRef.current) {
        pttActiveRef.current = false
        if (!call.getSnapshot().muted) call.mute()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
    }
  }, [call, isCallActive, state.phase, state.muted])
  useEffect(() => {
    const nextHeard = state.heard?.trim() ?? ''
    if (nextHeard && nextHeard !== lastHeardRef.current) {
      lastHeardRef.current = nextHeard
      setTranscript((items) => [
        ...items,
        { speaker: 'You', text: nextHeard, at: new Date().toISOString() },
      ])
    }
  }, [state.heard])
  useEffect(() => {
    const nextReply = state.reply?.trim() ?? ''
    if (nextReply && nextReply !== lastReplyRef.current) {
      lastReplyRef.current = nextReply
      setTranscript((items) => [
        ...items,
        { speaker: task.title, text: nextReply, at: new Date().toISOString() },
      ])
    }
  }, [state.reply, task.title])
  const transcriptText = useMemo(() => {
    const entries =
      transcript.length > 0
        ? transcript
        : [
            ...(state.heard ? [{ speaker: 'You', text: state.heard, at: '' }] : []),
            ...(state.reply ? [{ speaker: task.title, text: state.reply, at: '' }] : []),
          ]
    return entries
      .map((entry) =>
        entry.at
          ? `[${new Date(entry.at).toLocaleTimeString()}] ${entry.speaker}: ${entry.text}`
          : `${entry.speaker}: ${entry.text}`,
      )
      .join('\n\n')
  }, [transcript, state.heard, state.reply, task.title])
  const downloadTranscript = () => {
    if (!transcriptText) return
    const safeName = task.title.replace(/[^a-z0-9-_]+/gi, '-').toLowerCase() || 'bot-call'
    const blob = new Blob([`# Call transcript: ${task.title}\n\n${transcriptText}\n`], {
      type: 'text/markdown;charset=utf-8',
    })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `${safeName}-transcript.md`
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  const saveTranscriptToMemory = async () => {
    if (!transcriptText || !connected || !snapshot?.botsSupported || savingMemory) return
    setSavingMemory(true)
    setSavedMemoryNote('')
    try {
      const key = buildCallTranscriptMemoryKey(new Date())
      await request(
        '/api/memory/write',
        {
          scope: 'bot',
          botId: task.id,
          key,
          content: `# Call transcript: ${task.title}\n\n${transcriptText}`,
        },
        mutableStruct({ memory: memoryEntrySchema }),
      )
      setSavedMemoryNote(`Saved to memory (${key})`)
    } catch (cause) {
      setSavedMemoryNote(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setSavingMemory(false)
    }
  }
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
            {isCallActive && (
              <span className="ml-2 font-mono text-xs text-muted-foreground tabular-nums">
                {formatCallDuration(elapsedSeconds)}
              </span>
            )}
          </p>
          <p className="text-xs text-muted-foreground">{task.bot?.role}</p>
          {isCallActive && (
            <p className="text-micro text-muted-foreground">
              Shortcuts: <kbd className="rounded border px-1">M</kbd> mute · hold{' '}
              <kbd className="rounded border px-1">Space</kbd> push-to-talk / interrupt
            </p>
          )}
        </div>
        <div
          className="min-h-0 flex-1 space-y-3 overflow-auto rounded-lg bg-muted/40 p-3 text-sm"
          aria-label="Call transcript"
        >
          {transcriptText && (
            <div className="flex flex-wrap items-center justify-end gap-1.5 border-b border-border-hairline pb-2">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-6.5 gap-1 px-2 text-xs"
                onClick={() => {
                  void copyTextToClipboard(transcriptText)
                    .then(() => {
                      setCopiedTranscript(true)
                      setTimeout(() => setCopiedTranscript(false), 1800)
                    })
                    .catch(() => {})
                }}
              >
                <Copy aria-hidden="true" className="size-3" />
                {copiedTranscript ? 'Copied' : 'Copy transcript'}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-6.5 gap-1 px-2 text-xs"
                onClick={downloadTranscript}
              >
                <Download aria-hidden="true" className="size-3" />
                Download
              </Button>
              {snapshot?.botsSupported && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={!connected || savingMemory}
                  className="h-6.5 gap-1 px-2 text-xs"
                  onClick={() => void saveTranscriptToMemory()}
                >
                  <BookmarkPlus aria-hidden="true" className="size-3" />
                  {savingMemory ? 'Saving…' : 'Save to memory'}
                </Button>
              )}
            </div>
          )}
          {savedMemoryNote && (
            <p role="status" className="text-xs text-muted-foreground">
              {savedMemoryNote}
            </p>
          )}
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
