import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState, Platform } from 'react-native'
import { requireOptionalNativeModule } from 'expo'
import { File } from 'expo-file-system'
import { randomUUID } from 'expo-crypto'
import type { AudioRecorder, AudioStream, NativeAudioModule } from 'expo-audio'
import {
  decodeResult,
  dictationLanguageSchema,
  dictationStatusSchema,
  runtimeDictationResultSchema,
  runtimeDictationStreamFeedResultSchema,
  responses,
  type DictationLanguage,
  type DictationModelId,
} from '@dovo/protocol'
import type { useRuntime } from '../../runtime/connection/provider'
import type { DictationCallbacks, DictationState } from './dictation'
import {
  DICTATION_SAMPLE_RATE,
  DICTATION_STREAM_CHUNK_BYTES,
  dictationRecordingOptions,
  dictationUpload,
  meteringDbToLevel,
  normalizePcm16kMono,
  pcm16AudioLevel,
  pcmChunksToBase64,
  type DictationUpload,
} from './dictation-recording'
import {
  decideInterruptedDictation,
  evaluateDictationDestination,
  resolvePendingDictationChoice,
  type ActiveDictationDestination,
  type DictationRoute,
  type PendingDictationRecording,
} from './runtime-dictation-recovery'

const MAX_PCM_BYTES = 9_600_000

type Session = {
  id: string
  taskId?: string
  language: DictationLanguage
  origin: DictationRoute
  retainOnInterrupt: boolean
  getCurrentDestination?: () => ActiveDictationDestination
  deliverToOriginDraft?: (draftKey: string, text: string) => void
  upload: DictationUpload
  recorder?: AudioRecorder
  stream?: AudioStream
  streamSub?: { remove: () => void }
  streamFileUri?: string
  streamChunks: Uint8Array[]
  streamBufferedBytes: number
  streamTotalBytes: number
  streamFeedQueue: Promise<void>
  streamError?: unknown
  lastPreview: string
  streaming: boolean
  meterTimer?: ReturnType<typeof setInterval>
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
  transcribeRemote: (
    data: string,
    overrideUpload?: DictationUpload,
  ) => Promise<typeof runtimeDictationResultSchema.Type>
  startStreamRemote: () => Promise<unknown>
  feedStreamRemote: (data: string) => Promise<typeof runtimeDictationStreamFeedResultSchema.Type>
  finishStreamRemote: () => Promise<typeof runtimeDictationResultSchema.Type>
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
  /** The computer supports streaming PCM with live interim preview. */
  livePreviewSupported?: boolean
  originRuntimeId?: string
  originComputerName?: string
  originDraftKey?: string
  retainOnInterrupt?: boolean
  getCurrentDestination?: () => ActiveDictationDestination
  deliverToOriginDraft?: (draftKey: string, text: string) => void
}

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
    transcribeRemote: (data: string) => Promise<typeof runtimeDictationResultSchema.Type>
    callbacks: DictationCallbacks
    deliverToOriginDraft?: Session['deliverToOriginDraft']
  } | null>(null)
  const mounted = useRef(true)
  const active = useRef<Session | null>(null)
  const levelRef = useRef(0)
  const levelListeners = useRef(new Set<() => void>())
  const publishLevel = useCallback((value: number) => {
    const clamped = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0))
    if (clamped === levelRef.current) return
    levelRef.current = clamped
    levelListeners.current.forEach((listener) => listener())
  }, [])
  const getLevel = useCallback(() => levelRef.current, [])
  const subscribeLevel = useCallback((listener: () => void) => {
    levelListeners.current.add(listener)
    return () => {
      levelListeners.current.delete(listener)
    }
  }, [])
  const update = (patch: Partial<DictationState>) => {
    if (mounted.current) setState((current) => ({ ...current, ...patch }))
  }
  const flushStreamBuffer = (session: Session, force = false) => {
    if (!session.streaming || session.cancelled) return
    if (!force && session.streamBufferedBytes < DICTATION_STREAM_CHUNK_BYTES) return
    if (!session.streamChunks.length) return
    const payload = pcmChunksToBase64(session.streamChunks)
    session.streamChunks = []
    session.streamBufferedBytes = 0
    session.streamFeedQueue = session.streamFeedQueue.then(async () => {
      if (session.cancelled || session.streamError) return
      try {
        const result = await session.feedStreamRemote(payload)
        if (
          !session.cancelled &&
          active.current === session &&
          mounted.current &&
          result.text &&
          result.text !== session.lastPreview
        ) {
          session.lastPreview = result.text
          session.callbacks.onResult(result.text)
        }
      } catch (cause) {
        session.streamError ??= cause
      }
    })
  }
  const stopRecording = (session: Session) =>
    (session.stopped ??= (async () => {
      await session.setup
      clearInterval(session.meterTimer)
      session.meterTimer = undefined
      publishLevel(0)
      if (session.stream) {
        session.streamSub?.remove()
        session.streamSub = undefined
        if (session.streamFileUri) {
          try {
            const finalized = await session.stream.stopFileRecordingAsync()
            if (finalized.uri) session.streamFileUri = finalized.uri
          } catch {
            /* Stream stop below also finalizes any in-progress file recording. */
          }
        }
        session.stream.stop()
      }
      if (session.recorder) await session.recorder.stop()
    })())
  const cleanup = (session: Session) =>
    (session.cleanup ??= (async () => {
      clearTimeout(session.timer)
      clearInterval(session.meterTimer)
      session.meterTimer = undefined
      publishLevel(0)
      await session.setup.catch(() => {})
      try {
        await stopRecording(session)
      } catch {
        /* Failed setup or an interrupted recording has already stopped. */
      }
      try {
        if (session.stream) {
          session.streamSub?.remove()
          session.streamSub = undefined
          const streamUri = session.streamFileUri
          session.stream.release()
          session.stream = undefined
          if (streamUri && !session.retainedLocal) {
            const file = new File(streamUri)
            if (file.exists) file.delete()
          }
        }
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
    publishLevel(0)
    update({ isStarting: false, isRecording: false, isStopping: false })
  }
  const cancel = async () => {
    const session = active.current
    if (!session) return
    session.cancelled = true
    publishLevel(0)
    update({ isStarting: false, isRecording: false, isStopping: true })
    try {
      await Promise.all([cleanup(session), session.cancelRemote()])
    } finally {
      settle(session)
    }
  }
  const holdPendingRecording = (
    session: Session,
    pending: PendingDictationRecording,
    overrideUpload?: DictationUpload,
  ) => {
    session.retainedLocal = true
    pendingAction.current = {
      pending,
      transcribeRemote: (data) => session.transcribeRemote(data, overrideUpload),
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
    if (!session.recorder && !session.stream) {
      // User tapped Stop while still starting (before recorder initialized); abort cleanly so
      // startup never turns the microphone on after Stop was requested.
      await cancel()
      return
    }
    session.finishing = true
    clearTimeout(session.timer)
    publishLevel(0)
    update({ isRecording: false, isStopping: true })
    try {
      await stopRecording(session)
      if (session.cancelled) return
      if (session.streaming) {
        flushStreamBuffer(session, true)
        await session.streamFeedQueue
        if (session.cancelled) return
        if (session.streamError) throw session.streamError
        if (session.streamTotalBytes < 320) throw new Error('No speech was recorded.')
        const result = await session.finishStreamRemote()
        if (!session.cancelled && active.current === session && mounted.current)
          session.callbacks.onFinish(result.text)
        return
      }
      const uri = session.recorder?.uri
      if (!uri) throw new Error('The recording did not produce an audio file.')
      const file = new File(uri)
      if (file.size > MAX_PCM_BYTES)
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
    if (!session.retainOnInterrupt || (!session.recorder && !session.streamFileUri)) {
      await cancel()
      return
    }
    session.finishing = true
    clearTimeout(session.timer)
    publishLevel(0)
    update({ isRecording: false, isStopping: true })
    try {
      await stopRecording(session)
      if (session.streaming) {
        await session.cancelRemote().catch(() => {})
      }
      const uri = session.streaming ? session.streamFileUri : session.recorder?.uri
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
        holdPendingRecording(
          session,
          decision.pending,
          session.streaming ? { format: 'encoded' } : undefined,
        )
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
    const initialUpload = dictationUpload(input.m4aSupported === true)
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
      upload: initialUpload,
      streamChunks: [],
      streamBufferedBytes: 0,
      streamTotalBytes: 0,
      streamFeedQueue: Promise.resolve(),
      lastPreview: '',
      streaming: false,
      cancelled: false,
      stopRequested: false,
      finishing: false,
      retainedLocal: false,
      callbacks,
      setup: Promise.resolve(),
      cancelRemote: () => call('/api/dictation/cancel', { id: session.id }, responses.ok),
      startStreamRemote: () =>
        call(
          '/api/dictation/stream/start',
          {
            id: session.id,
            ...(session.taskId ? { taskId: session.taskId } : {}),
            language: session.language,
            ...(modelId ? { modelId } : {}),
          },
          responses.ok,
        ),
      feedStreamRemote: (data) =>
        call(
          '/api/dictation/stream/feed',
          { id: session.id, data },
          runtimeDictationStreamFeedResultSchema,
        ),
      finishStreamRemote: () =>
        call('/api/dictation/stream/finish', { id: session.id }, runtimeDictationResultSchema),
      transcribeRemote: (data, overrideUpload) =>
        call(
          '/api/dictation/transcribe',
          {
            id: session.id,
            ...(session.taskId ? { taskId: session.taskId } : {}),
            language: session.language,
            ...(modelId ? { modelId } : {}),
            ...(overrideUpload ?? session.upload),
            data,
          },
          runtimeDictationResultSchema,
        ),
    }
    active.current = session
    publishLevel(0)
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

      const AudioStreamCtor = audio.AudioModule?.AudioStream
      const canStream = input.livePreviewSupported === true && typeof AudioStreamCtor === 'function'
      if (canStream) {
        await session.startStreamRemote()
        if (session.cancelled || session.stopRequested) {
          await session.cancelRemote().catch(() => {})
          return
        }
        const stream = new AudioStreamCtor({
          sampleRate: DICTATION_SAMPLE_RATE,
          channels: 1,
          encoding: 'int16',
        })
        session.stream = stream
        session.streaming = true
        session.streamSub = stream.addListener('audioStreamBuffer', (buffer) => {
          if (session.cancelled || session.finishing) return
          const normalized = normalizePcm16kMono(buffer.data, buffer.sampleRate, buffer.channels)
          if (!normalized.byteLength) return
          publishLevel(pcm16AudioLevel(normalized))
          if (session.streamTotalBytes + normalized.byteLength > MAX_PCM_BYTES) {
            void stop()
            return
          }
          session.streamTotalBytes += normalized.byteLength
          session.streamChunks.push(normalized)
          session.streamBufferedBytes += normalized.byteLength
          flushStreamBuffer(session, false)
        })
        try {
          await stream.start()
          if (session.retainOnInterrupt && typeof stream.startFileRecordingAsync === 'function') {
            try {
              const started = await stream.startFileRecordingAsync({ format: 'wav' })
              session.streamFileUri = started.uri
            } catch {
              /* Local interruption retention is optional when live streaming. */
            }
          }
        } catch {
          // Fall back to AudioRecorder batch mode if native AudioStream cannot open.
          session.streamSub?.remove()
          session.streamSub = undefined
          stream.stop()
          stream.release()
          session.stream = undefined
          session.streaming = false
          session.streamChunks = []
          session.streamBufferedBytes = 0
          session.streamTotalBytes = 0
          await session.cancelRemote().catch(() => {})
        }
        if (session.streaming) {
          if (session.cancelled || session.stopRequested) return
          session.timer = setTimeout(() => void stop(), 299000)
          update({ isStarting: false, isRecording: true })
          return
        }
      }

      session.audioMode = true
      await audio.setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true })
      if (session.cancelled || session.stopRequested) {
        await audio.setAudioModeAsync({ allowsRecording: false })
        return
      }
      const prepareBatchRecorder = async (upload: DictationUpload) => {
        const options = dictationRecordingOptions(audio, upload)
        // The imperative native constructor takes flattened platform options. The SDK hook
        // normally performs this step, but this recorder is created only after opt-in.
        const recorder = new audio.AudioModule.AudioRecorder({
          ...options,
          ...(Platform.OS === 'ios' ? options.ios : options.android),
        })
        try {
          await recorder.prepareToRecordAsync()
          return recorder
        } catch (cause) {
          recorder.release()
          throw cause
        }
      }
      try {
        session.recorder = await prepareBatchRecorder(session.upload)
      } catch (cause) {
        if (session.upload.format !== 'm4a') throw cause
        // If an audio route rejects AAC at 16 kHz mono, fall back to linear PCM WAV / ADTS.
        session.upload = dictationUpload(false)
        session.recorder = await prepareBatchRecorder(session.upload)
      }
      if (session.cancelled || session.stopRequested) return
      session.recorder.record()
      session.meterTimer = setInterval(() => {
        if (session.cancelled || session.finishing || !session.recorder) return
        try {
          const recStatus = session.recorder.getStatus()
          publishLevel(meteringDbToLevel(recStatus.metering))
        } catch {
          /* Metering is best-effort for waveform animation. */
        }
      }, 120)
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
    getLevel,
    subscribeLevel,
    start,
    stop,
    cancel,
    clearError: () => update({ error: null }),
  }
}
