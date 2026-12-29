import { useEffect, useRef, useState } from 'react'
import { AppState, Platform } from 'react-native'
import { requireOptionalNativeModule } from 'expo'
import { File } from 'expo-file-system'
import { randomUUID } from 'expo-crypto'
import type { AudioRecorder, NativeAudioModule } from 'expo-audio'
import {
  decodeResult,
  dictationLanguageSchema,
  dictationStatusSchema,
  runtimeDictationResultSchema,
  responses,
  type DictationLanguage,
  type DictationModelId,
} from '@dovo/protocol'
import type { useRuntime } from '../../runtime/connection/provider'
import type { DictationCallbacks, DictationState } from './dictation'
import { dictationRecordingOptions, dictationUpload } from './dictation-recording'
import {
  decideInterruptedDictation,
  evaluateDictationDestination,
  resolvePendingDictationChoice,
  type ActiveDictationDestination,
  type DictationRoute,
  type PendingDictationRecording,
} from './runtime-dictation-recovery'

type Session = {
  id: string
  taskId?: string
  language: DictationLanguage
  origin: DictationRoute
  retainOnInterrupt: boolean
  getCurrentDestination?: () => ActiveDictationDestination
  deliverToOriginDraft?: (draftKey: string, text: string) => void
  recorder?: AudioRecorder
  cancelled: boolean
  stopRequested: boolean
  finishing: boolean
  retainedLocal: boolean
  callbacks: DictationCallbacks
  timer?: ReturnType<typeof setTimeout>
  setup: Promise<void>
  stopped?: Promise<void>
  cleanup?: Promise<void>
  audioMode?: boolean
  transcribeRemote: (data: string) => Promise<typeof runtimeDictationResultSchema.Type>
  cancelRemote: () => Promise<unknown>
}

export type RuntimeSpeechInput = {
  taskId?: string
  call: ReturnType<typeof useRuntime>['call']
  ready: boolean
  unavailableReason?: string
  language: string
  modelId?: DictationModelId
  /** The computer accepts the original recording. */
  m4aSupported?: boolean
  originRuntimeId?: string
  originComputerName?: string
  originDraftKey?: string
  retainOnInterrupt?: boolean
  getCurrentDestination?: () => ActiveDictationDestination
  deliverToOriginDraft?: (draftKey: string, text: string) => void
}

const emptyLevel = () => 0
const noopSubscribeLevel = () => () => {}

export function useRuntimeDictation() {
  const [state, setState] = useState<DictationState>({
    locale: '',
    isStarting: false,
    isRecording: false,
    isStopping: false,
    available: true,
    onDeviceAvailable: null,
    permissionDenied: false,
    error: null,
  })
  const [pendingRecording, setPendingRecording] = useState<PendingDictationRecording | null>(null)
  const pendingAction = useRef<{
    pending: PendingDictationRecording
    transcribeRemote: Session['transcribeRemote']
    callbacks: DictationCallbacks
    deliverToOriginDraft?: Session['deliverToOriginDraft']
  } | null>(null)
  const mounted = useRef(true)
  const active = useRef<Session | null>(null)
  const update = (patch: Partial<DictationState>) => {
    if (mounted.current) setState((current) => ({ ...current, ...patch }))
  }
  const stopRecording = (session: Session) =>
    (session.stopped ??= (async () => {
      await session.setup
      if (session.recorder) await session.recorder.stop()
    })())
  const cleanup = (session: Session) =>
    (session.cleanup ??= (async () => {
      clearTimeout(session.timer)
      await session.setup.catch(() => {})
      try {
        await stopRecording(session)
      } catch {
        /* Failed setup or an interrupted recording has already stopped. */
      }
      try {
        if (session.recorder) {
          const uri = session.recorder.uri
          session.recorder.release()
          if (uri && !session.retainedLocal) {
            const file = new File(uri)
            if (file.exists) file.delete()
          }
        }
      } finally {
        if (session.audioMode) {
          const audio = await import('expo-audio')
          await audio.setAudioModeAsync({ allowsRecording: false })
        }
      }
    })())
  const settle = (session: Session) => {
    if (active.current !== session) return
    active.current = null
    update({ isStarting: false, isRecording: false, isStopping: false })
  }
  const cancel = async () => {
    const session = active.current
    if (!session) return
    session.cancelled = true
    update({ isStarting: false, isRecording: false, isStopping: true })
    try {
      await Promise.all([cleanup(session), session.cancelRemote()])
    } finally {
      settle(session)
    }
  }
  const holdPendingRecording = (session: Session, pending: PendingDictationRecording) => {
    session.retainedLocal = true
    pendingAction.current = {
      pending,
      transcribeRemote: session.transcribeRemote,
      callbacks: session.callbacks,
      deliverToOriginDraft: session.deliverToOriginDraft,
    }
    if (mounted.current) setPendingRecording(pending)
  }
  const resumePendingRecording = async () => {
    const held = pendingAction.current
    if (!held) return
    pendingAction.current = null
    if (mounted.current) setPendingRecording(null)
    update({ isStopping: true, error: null })
    try {
      await resolvePendingDictationChoice(held.pending, 'resume-origin', {
        readBase64: async (uri) => new File(uri).base64(),
        deleteLocalFile: (uri) => {
          const file = new File(uri)
          if (file.exists) file.delete()
        },
        transcribeOnOrigin: (_route, payload) => held.transcribeRemote(payload.data),
        deliverToOriginDraft: (draftKey, text) => {
          if (held.deliverToOriginDraft) held.deliverToOriginDraft(draftKey, text)
          else held.callbacks.onFinish(text)
        },
      })
    } catch (cause) {
      update({ error: String(cause) })
    } finally {
      update({ isStopping: false })
    }
  }
  const discardPendingRecording = async () => {
    const held = pendingAction.current
    pendingAction.current = null
    if (mounted.current) setPendingRecording(null)
    if (!held) return
    await resolvePendingDictationChoice(held.pending, 'discard', {
      readBase64: async () => '',
      deleteLocalFile: (uri) => {
        const file = new File(uri)
        if (file.exists) file.delete()
      },
      transcribeOnOrigin: async () => ({ text: '' }),
      deliverToOriginDraft: () => {},
    })
  }
  const stop = async () => {
    const session = active.current
    if (!session || session.cancelled || session.finishing) return
    session.stopRequested = true
    if (!session.recorder) {
      // User tapped Stop while still starting (before recorder initialized); abort cleanly so
      // startup never turns the microphone on after Stop was requested.
      await cancel()
      return
    }
    session.finishing = true
    clearTimeout(session.timer)
    update({ isRecording: false, isStopping: true })
    try {
      await stopRecording(session)
      if (session.cancelled) return
      const uri = session.recorder.uri
      if (!uri) throw new Error('The recording did not produce an audio file.')
      const file = new File(uri)
      if (file.size > 9600000)
        throw new Error('The recording is too large. Record a shorter message.')
      // Recheck original computer and transcription model before any audio leaves the phone (#52).
      if (session.getCurrentDestination) {
        const check = evaluateDictationDestination(session.origin, session.getCurrentDestination())
        if (check.action === 'confirm-destination') {
          holdPendingRecording(session, {
            id: session.id,
            reason: 'destination-changed',
            uri,
            size: file.size,
            language: session.language,
            origin: check.origin,
            currentDestination: check.current,
            createdAt: Date.now(),
          })
          return
        }
      }
      const data = await file.base64()
      if (session.cancelled) return
      const result = await session.transcribeRemote(data)
      if (!session.cancelled && active.current === session && mounted.current)
        session.callbacks.onFinish(result.text)
    } catch (cause) {
      if (!session.cancelled) update({ error: String(cause) })
    } finally {
      try {
        await cleanup(session)
      } catch (cause) {
        update({ error: `Could not clear the recording: ${String(cause)}` })
      }
      settle(session)
    }
  }
  const interruptToBackground = async () => {
    const session = active.current
    if (!session || session.cancelled || session.finishing) return
    if (!session.retainOnInterrupt || !session.recorder) {
      await cancel()
      return
    }
    session.finishing = true
    clearTimeout(session.timer)
    update({ isRecording: false, isStopping: true })
    try {
      await stopRecording(session)
      const uri = session.recorder.uri
      const size = uri ? new File(uri).size : 0
      const decision = decideInterruptedDictation({
        retainLocalOnInterrupt: session.retainOnInterrupt,
        id: session.id,
        uri,
        size,
        language: session.language,
        origin: session.origin,
      })
      if (decision.action === 'retain-local') {
        holdPendingRecording(session, decision.pending)
      }
    } catch (cause) {
      if (!session.cancelled) update({ error: String(cause) })
    } finally {
      try {
        await cleanup(session)
      } catch (cause) {
        update({ error: `Could not clear the recording: ${String(cause)}` })
      }
      settle(session)
    }
  }
  const start = async (input: RuntimeSpeechInput, callbacks: DictationCallbacks) => {
    if (active.current) return
    const { taskId, call, ready, unavailableReason, modelId } = input
    const language = decodeResult(dictationLanguageSchema, input.language || 'auto')
    const upload = dictationUpload(input.m4aSupported === true)
    const session: Session = {
      id: randomUUID(),
      taskId,
      language: language.success ? language.data : 'auto',
      origin: {
        runtimeId: input.originRuntimeId ?? '',
        computerName: input.originComputerName ?? 'Original computer',
        modelId,
        draftKey: input.originDraftKey ?? '',
        taskId,
      },
      retainOnInterrupt: input.retainOnInterrupt === true,
      getCurrentDestination: input.getCurrentDestination,
      deliverToOriginDraft: input.deliverToOriginDraft,
      cancelled: false,
      stopRequested: false,
      finishing: false,
      retainedLocal: false,
      callbacks,
      setup: Promise.resolve(),
      cancelRemote: () => call('/api/dictation/cancel', { id: session.id }, responses.ok),
      transcribeRemote: (data) =>
        call(
          '/api/dictation/transcribe',
          {
            id: session.id,
            ...(session.taskId ? { taskId: session.taskId } : {}),
            language: session.language,
            ...(modelId ? { modelId } : {}),
            ...upload,
            data,
          },
          runtimeDictationResultSchema,
        ),
    }
    active.current = session
    update({ isStarting: true, error: null, permissionDenied: false })
    session.setup = (async () => {
      if (!ready)
        throw new Error(
          unavailableReason ||
            'Reconnect to the selected speech computer. Choose a default dictation device in Speech settings.',
        )
      if (!requireOptionalNativeModule<NativeAudioModule>('ExpoAudio'))
        throw new Error('Update this phone’s Dovo build to record audio for its paired computer.')
      const audio = await import('expo-audio')
      const permission = await audio.requestRecordingPermissionsAsync()
      if (!permission.granted) {
        update({ permissionDenied: true })
        throw new Error('Allow microphone access for Dovo in system settings.')
      }
      if (session.cancelled || session.stopRequested) return
      const status = await call(
        '/api/dictation/status',
        modelId ? { modelId } : {},
        dictationStatusSchema,
      )
      if (!status.engine || !status.model)
        throw new Error('Download the speech model on the selected computer in Speech settings.')
      if (session.cancelled || session.stopRequested) return
      session.audioMode = true
      await audio.setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true })
      if (session.cancelled || session.stopRequested) {
        await audio.setAudioModeAsync({ allowsRecording: false })
        return
      }
      const options = dictationRecordingOptions(audio, upload)
      // The imperative native constructor takes flattened platform options. The SDK hook
      // normally performs this step, but this recorder is created only after opt-in.
      session.recorder = new audio.AudioModule.AudioRecorder({
        ...options,
        ...(Platform.OS === 'ios' ? options.ios : options.android),
      })
      await session.recorder.prepareToRecordAsync()
      if (session.cancelled || session.stopRequested) return
      session.recorder.record()
      session.timer = setTimeout(() => void stop(), 299000)
      update({ isStarting: false, isRecording: true })
    })()
    try {
      await session.setup
    } catch (cause) {
      if (!session.cancelled) update({ error: String(cause) })
      try {
        await cleanup(session)
      } catch (error) {
        update({ error: `Could not clear the recording: ${String(error)}` })
      }
      settle(session)
    }
  }
  const cancelRef = useRef(cancel)
  cancelRef.current = cancel
  const interruptRef = useRef(interruptToBackground)
  interruptRef.current = interruptToBackground
  useEffect(() => {
    mounted.current = true
    const cancelCurrent = () =>
      void cancelRef
        .current()
        .catch((cause: unknown) =>
          update({ error: `Could not confirm dictation stopped: ${String(cause)}` }),
        )
    const interruptCurrent = () =>
      void interruptRef
        .current()
        .catch((cause: unknown) =>
          update({ error: `Could not preserve interrupted dictation: ${String(cause)}` }),
        )
    const subscription = AppState.addEventListener('change', (value) => {
      if (value === 'background') interruptCurrent()
    })
    return () => {
      mounted.current = false
      subscription.remove()
      cancelCurrent()
    }
  }, [])
  return {
    ...state,
    pendingRecording,
    resumePendingRecording,
    discardPendingRecording,
    getLevel: emptyLevel,
    subscribeLevel: noopSubscribeLevel,
    start,
    stop,
    cancel,
    clearError: () => update({ error: null }),
  }
}
