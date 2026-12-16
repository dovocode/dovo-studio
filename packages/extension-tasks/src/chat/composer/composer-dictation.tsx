import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from 'react'
import { createPortal } from 'react-dom'
import { desktopDictationBridge } from '@dovo/protocol'
import {
  composerRecoveryKey,
  useAppPreferences,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import { useSelectedWorkspace, useWorkspaceLiveRef } from '../../workspace-selector'
import { dictationSession } from '@dovo/studio-core/dictation-session'
import { useRuntimeDictationBridge } from '@dovo/studio-core/runtime-dictation'
import { Button, IconButton } from '@dovo/studio-ui'
import { LiveDictationWaveform } from '@dovo/studio-ui/dictation-waveform'
import { Mic, Square, LoaderCircle } from 'lucide-react'
import type { createComposerDraft } from './composer-draft'
import { recordDictation, insertDictation } from './dictation-audio'
import { createRawVoiceWavFile } from './raw-audio-wav'
import { composerSelection } from './composer-input'
import { ConversationVisibilityContext } from '../conversation-visibility'

const selectComposerDictationWorkspace = (store: WorkspaceContextValue) => ({
  request: store.request,
  connection: store.connection,
  runtimeId: store.snapshot?.runtimeId ?? store.connection?.runtimeId,
  runtimeDictationSupported: store.snapshot?.runtimeDictationSupported === true,
  dictationModelSelectionSupported: store.snapshot?.dictationModelSelectionSupported === true,
})
export function ComposerDictation({
  controller,
  taskId,
  input,
  disabled,
  onActive,
  transientId,
  feedbackTarget,
  hideTrigger = false,
  onAttachRawAudio,
}: {
  taskId: string
  controller: ReturnType<typeof createComposerDraft>
  input: RefObject<HTMLElement | null>
  disabled: boolean
  onActive: (active: boolean) => void
  transientId?: string
  feedbackTarget?: HTMLElement | null
  hideTrigger?: boolean
  onAttachRawAudio?: (file: File) => void
}) {
  const visible = useContext(ConversationVisibilityContext)
  const {
    request,
    connection,
    runtimeId,
    runtimeDictationSupported,
    dictationModelSelectionSupported,
  } = useSelectedWorkspace(selectComposerDictationWorkspace)
  const workspaceRef = useWorkspaceLiveRef()
  const preferences = useAppPreferences()
  const threadScope = composerRecoveryKey(connection, taskId)
  const scope = transientId ? JSON.stringify([threadScope, transientId]) : threadScope
  const runtimeBridge = useRuntimeDictationBridge(
    request,
    taskId,
    scope,
    dictationModelSelectionSupported ? preferences.dictationModelId : undefined,
  )
  const remote = !!runtimeId && preferences.runtimeDictationIds.includes(runtimeId)
  const bridge = remote
    ? runtimeBridge
    : desktopDictationBridge(preferences.dictationProvider, preferences.dictationModelId)
  const rawAudioMode = preferences.rawAudioAttachments && !!onAttachRawAudio
  const enabled = rawAudioMode || remote || preferences.dictationEnabled
  const inline = visible && (rawAudioMode || !!bridge) && enabled
  const [rawRecording, setRawRecording] = useState(false)
  const [rawError, setRawError] = useState('')
  const rawSessionRef = useRef<{
    abort: AbortController
    recorder?: { stop(): Promise<void>; cancel(): void }
    chunks: Int16Array[]
  } | null>(null)
  useEffect(() => {
    return () => {
      rawSessionRef.current?.abort.abort()
      rawSessionRef.current?.recorder?.cancel()
      rawSessionRef.current = null
    }
  }, [])
  const state = useSyncExternalStore(
    dictationSession.subscribe,
    dictationSession.read,
    dictationSession.read,
  )
  const own = state?.scope === scope
  const mounted = useRef<{ scope: string; controller: typeof controller } | undefined>(undefined)
  useEffect(() => {
    mounted.current = { scope, controller }
    return () => {
      mounted.current = undefined
    }
  }, [controller, scope])
  useEffect(() => {
    if (!transientId) return
    return () => {
      if (dictationSession.read()?.scope === scope) void dictationSession.cancel()
    }
  }, [scope, transientId])
  useEffect(() => {
    onActive(
      rawRecording ||
        (!!own && !!state && ['starting', 'recording', 'transcribing'].includes(state.phase)),
    )
  }, [rawRecording, own, state?.phase, onActive])
  useLayoutEffect(() => {
    if (inline && !transientId) return dictationSession.showInComposer(scope)
  }, [inline, scope, transientId])
  if ((!bridge && !rawAudioMode) || !enabled) return null
  const stopRawAudio = async (cancel = false) => {
    const active = rawSessionRef.current
    if (!active) return
    rawSessionRef.current = null
    setRawRecording(false)
    if (cancel) {
      active.abort.abort()
      active.recorder?.cancel()
      return
    }
    try {
      await active.recorder?.stop()
    } catch {
      // Finalize whatever PCM frames were captured before stop.
    }
    if (active.chunks.length && onAttachRawAudio) {
      onAttachRawAudio(createRawVoiceWavFile(active.chunks, 16_000))
    }
  }
  const startRawAudio = async () => {
    if (disabled || rawRecording || state || !onAttachRawAudio) return
    setRawError('')
    const abort = new AbortController()
    const chunks: Int16Array[] = []
    const session: NonNullable<typeof rawSessionRef.current> = { abort, chunks }
    rawSessionRef.current = session
    setRawRecording(true)
    try {
      session.recorder = await recordDictation(
        abort.signal,
        () => void stopRawAudio(false),
        (err) => {
          setRawError(err.message)
          void stopRawAudio(true)
        },
        (pcm) => {
          chunks.push(new Int16Array(pcm.slice(0)))
        },
      )
    } catch (cause) {
      rawSessionRef.current = null
      setRawRecording(false)
      setRawError(cause instanceof Error ? cause.message : String(cause))
    }
  }
  const start = () => {
    if (rawAudioMode) {
      void startRawAudio()
      return
    }
    if (!bridge || disabled || state || (remote && !runtimeDictationSupported)) return
    const draft = controller.text
    const selection = composerSelection(input.current, draft.length)
    void dictationSession.start({
      scope,
      taskId,
      runtimeId,
      remote,
      transient: transientId ? true : undefined,
      title:
        workspaceRef.current.workspace.tasks.find((task) => task.id === taskId)?.title ?? 'Thread',
      bridge,
      language: preferences.dictationLanguage,
      capture: recordDictation,
      accept(text) {
        if (
          mounted.current?.scope !== scope ||
          mounted.current.controller !== controller ||
          controller.text !== draft
        )
          return false
        controller.update(insertDictation(draft, text, selection.start, selection.end))
        controller.flush()
        input.current?.focus()
        return true
      },
    })
  }
  const feedback = inline && own && (
    <div aria-label="Composer dictation" className="space-y-1 px-3 pt-2 text-xs">
      {state.phase === 'error' ? (
        <p role="alert" className="text-destructive">
          {state.error}
        </p>
      ) : (
        <div className="flex items-center gap-2">
          {state.phase === 'recording' && (
            <LiveDictationWaveform active size="sm" className="shrink-0" />
          )}
          <p role="status" className="text-muted-foreground">
            {state.phase === 'starting'
              ? 'Preparing microphone…'
              : state.phase === 'recording'
                ? 'Recording… Escape cancels.'
                : state.phase === 'transcribing'
                  ? 'Transcribing…'
                  : 'Review transcript'}
          </p>
        </div>
      )}
      {(state.transcript || state.preview) && (
        <textarea
          aria-label={state.transcript ? 'Dictation transcript' : 'Live dictation preview'}
          readOnly
          value={state.transcript || state.preview}
          rows={2}
          className="w-full resize-y rounded border bg-background px-2 py-1"
        />
      )}
      <div className="flex flex-wrap gap-2">
        {state.transcript && (
          <Button
            type="button"
            size="sm"
            disabled={disabled}
            onClick={() => {
              const selection = composerSelection(input.current, controller.text.length)
              controller.update(
                insertDictation(controller.text, state.transcript, selection.start, selection.end),
              )
              controller.flush()
              dictationSession.clear()
              input.current?.focus()
            }}
          >
            Insert transcript
          </Button>
        )}
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => void dictationSession.cancel()}
        >
          {transientId && state.phase === 'error' ? 'Dismiss' : 'Cancel dictation'}
        </Button>
      </div>
    </div>
  )
  const rawFeedback = inline && (rawRecording || rawError) && (
    <div aria-label="Raw audio recording" className="space-y-1 px-3 pt-2 text-xs">
      {rawError ? (
        <p role="alert" className="text-destructive">
          {rawError}
        </p>
      ) : (
        <div className="flex items-center gap-2">
          <LiveDictationWaveform active size="sm" className="shrink-0" />
          <p role="status" className="text-muted-foreground">
            Recording raw WAV audio…
          </p>
          <Button type="button" size="sm" variant="outline" onClick={() => void stopRawAudio(true)}>
            Cancel
          </Button>
        </div>
      )}
    </div>
  )
  return (
    <>
      {(!hideTrigger || own || rawRecording) && (
        <IconButton
          type="button"
          className="size-7"
          label={
            rawRecording
              ? 'Stop and attach WAV audio'
              : own && state?.phase === 'recording'
                ? 'Stop dictation'
                : state
                  ? 'Dictation in progress'
                  : rawAudioMode
                    ? 'Record WAV audio attachment'
                    : transientId
                      ? 'Dictate comment'
                      : 'Dictate message'
          }
          disabled={
            disabled ||
            (!rawRecording && !!state && !(own && state.phase === 'recording')) ||
            (!rawAudioMode && remote && !runtimeDictationSupported)
          }
          onClick={() =>
            rawRecording
              ? void stopRawAudio(false)
              : own && state?.phase === 'recording'
                ? void dictationSession.finish()
                : start()
          }
        >
          {rawRecording || (own && state?.phase === 'recording') ? (
            <Square className="size-3.5 text-status-error" />
          ) : state ? (
            <LoaderCircle className="size-3.5 animate-spin" />
          ) : (
            <Mic className="size-3.5" />
          )}
        </IconButton>
      )}
      {feedbackTarget
        ? createPortal(rawFeedback || feedback, feedbackTarget)
        : rawFeedback || feedback}
    </>
  )
}
