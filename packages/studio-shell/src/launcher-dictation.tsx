import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
} from 'react'
import {
  ArrowLeft,
  Check,
  ClipboardPaste,
  Copy,
  Download,
  LoaderCircle,
  MessageSquarePlus,
  Mic,
  RotateCcw,
  Sparkles,
  Square,
  Wand2,
  X,
} from 'lucide-react'
import {
  cleanedDictationSchema,
  createRuntimeClient,
  decode,
  desktopDictationBridge,
  dictationDownloadProgress,
  dictationLanguages,
  dictationLanguageSchema,
  dictationModelIdSchema,
  dictationModelList,
  resolveDictationModel,
  dictationStatusSchema,
  randomUUID,
  type DictationStatus,
  type LauncherContext,
  type RuntimeRegistry,
  type TaskLauncherBridge,
} from '@dovo/protocol'
import { updateAppPreferences, useAppPreferences } from '@dovo/studio-core'
import { dictationSession, recordDictation } from '@dovo/studio-core/dictation-session'
import { Badge, Button, ChoicePicker, Kbd, StatusDot } from '@dovo/studio-ui'
import { LiveDictationWaveform } from '@dovo/studio-ui/dictation-waveform'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import {
  LAUNCHER_FOOTER_BAR,
  LAUNCHER_HEADER_BAR,
  LAUNCHER_MODULE_CARD,
} from './launcher-thread-style'

const SCOPE = 'launcher-dictation'
const mac = typeof navigator !== 'undefined' && navigator.platform.includes('Mac')
const downloadId = randomUUID()

function formatElapsed(seconds: number) {
  const mins = Math.floor(seconds / 60)
  const secs = seconds % 60
  return `${mins}:${secs.toString().padStart(2, '0')}`
}

export function LauncherDictation({
  bridge,
  registry,
  appContext,
  hotkeyShortcut,
  autoPaste,
  onAutoPasteChange,
  openedDirectly,
  back,
  onAskAi,
  onStartThread,
}: {
  bridge: TaskLauncherBridge
  registry: RuntimeRegistry
  appContext?: LauncherContext
  hotkeyShortcut?: string
  autoPaste: boolean
  onAutoPasteChange: (next: boolean) => void
  openedDirectly: boolean
  back: () => void
  onAskAi: (text: string) => void
  onStartThread: (text: string) => void
}) {
  const uiText = useInterfaceText()

  const prefs = useAppPreferences()
  const activeModel = resolveDictationModel(prefs.dictationModelId)
  const speechBridge = useMemo(
    () => desktopDictationBridge(prefs.dictationProvider, activeModel.id),
    [prefs.dictationProvider, activeModel.id],
  )
  const session = useSyncExternalStore(
    dictationSession.subscribe,
    dictationSession.read,
    dictationSession.read,
  )
  const own = session?.scope === SCOPE
  const [status, setStatus] = useState<DictationStatus | null>(null)
  const [statusError, setStatusError] = useState('')
  const [installing, setInstalling] = useState(false)
  const [transcript, setTranscript] = useState('')
  const [rawTranscript, setRawTranscript] = useState<string | null>(null)
  const [cleaning, setCleaning] = useState(false)
  const [pasting, setPasting] = useState(false)
  const [copiedNotice, setCopiedNotice] = useState(false)
  const [actionError, setActionError] = useState('')
  const [elapsed, setElapsed] = useState(0)
  const [hudHovered, setHudHovered] = useState(false)

  const finishModeRef = useRef<'paste' | 'copy' | 'review'>(autoPaste ? 'paste' : 'review')
  const autoPasteRef = useRef(autoPaste)
  autoPasteRef.current = autoPaste
  const autoStartedRef = useRef(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const liveScrollRef = useRef<HTMLDivElement>(null)

  const activeProfile = useMemo(
    () => registry.profiles.find((p) => p.id === registry.activeId) ?? registry.profiles[0],
    [registry],
  )

  const refreshStatus = useCallback(async () => {
    if (!speechBridge) return null
    try {
      const next = decode(dictationStatusSchema, await speechBridge.status())
      setStatus(next)
      setStatusError('')
      return next
    } catch (cause) {
      setStatusError(cause instanceof Error ? cause.message : String(cause))
      return null
    }
  }, [speechBridge])

  useEffect(() => {
    void refreshStatus()
  }, [refreshStatus])

  useEffect(() => {
    if (!installing && !status?.downloading) return
    const timer = setInterval(() => void refreshStatus(), 500)
    return () => clearInterval(timer)
  }, [installing, status?.downloading, refreshStatus])

  const isRecording = own && session?.phase === 'recording'
  const isStarting = own && session?.phase === 'starting'
  const isTranscribing = own && session?.phase === 'transcribing'
  const isBusy = isStarting || isRecording || isTranscribing
  const ready = !!status?.engine && !!status?.model
  const otherSessionRunning = !!session && !own
  const sessionError = own && session?.phase === 'error' ? session.error : ''
  const liveText = own ? session?.preview || session?.transcript || '' : ''
  const hasBlockingError = Boolean(sessionError || statusError || actionError)
  const hudMode =
    Boolean(speechBridge) &&
    !otherSessionRunning &&
    (ready || (!status && !statusError)) &&
    !hasBlockingError &&
    (isBusy || pasting || !transcript)

  useEffect(() => {
    if (!isRecording) return
    setElapsed(0)
    const started = Date.now()
    const timer = setInterval(() => {
      setElapsed(Math.floor((Date.now() - started) / 1000))
    }, 250)
    return () => clearInterval(timer)
  }, [isRecording])

  useEffect(() => {
    const el = liveScrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [liveText])

  useEffect(() => {
    void bridge.studio?.setBlurPolicy?.('keep').catch(() => {})
    const preset = hudMode ? 'dictation-compact' : 'dictation-review'
    void bridge.studio?.setWindowPreset?.(preset).catch(() => {})
  }, [bridge.studio, hudMode])

  const deliverPaste = useCallback(
    async (text: string) => {
      const cleaned = text.trim()
      if (!cleaned) return
      setPasting(true)
      setActionError('')
      try {
        if (bridge.studio?.pasteText) {
          const result = await bridge.studio.pasteText(cleaned)
          if (result && result.status === 'copied-only') {
            setTranscript(cleaned)
            setCopiedNotice(true)
            setActionError(
              result.reason === 'target-verification-failed'
                ? 'Copied to clipboard — the original window could not be verified, so automatic paste was skipped.'
                : mac
                  ? 'Copied to clipboard — grant Accessibility access to Dovo Studio in System Settings for automatic paste.'
                  : 'Copied to clipboard — automatic paste is unavailable for this window.',
            )
          }
        } else {
          await copyTextToClipboard(cleaned)
          await bridge.dismiss()
        }
      } catch (cause) {
        setActionError(cause instanceof Error ? cause.message : String(cause))
        setTranscript(cleaned)
      } finally {
        setPasting(false)
      }
    },
    [bridge],
  )

  const deliverCopy = useCallback(
    async (text: string) => {
      const cleaned = text.trim()
      if (!cleaned) return
      setActionError('')
      try {
        await copyTextToClipboard(cleaned)
        setCopiedNotice(true)
        await bridge.dismiss()
      } catch (cause) {
        setActionError(cause instanceof Error ? cause.message : String(cause))
      }
    },
    [bridge],
  )

  const startRecording = useCallback(() => {
    if (!speechBridge) return
    const active = dictationSession.read()
    if (active && active.scope !== SCOPE) return
    if (active?.scope === SCOPE && active.phase === 'error') dictationSession.clear()
    setActionError('')
    setCopiedNotice(false)
    setRawTranscript(null)
    finishModeRef.current = autoPasteRef.current ? 'paste' : 'review'
    void dictationSession.start({
      scope: SCOPE,
      taskId: SCOPE,
      transient: true,
      title: 'System dictation',
      bridge: speechBridge,
      language: prefs.dictationLanguage,
      capture: recordDictation,
      accept(text) {
        const cleaned = text.trim()
        if (!cleaned) return true
        const mode = finishModeRef.current
        setTranscript(cleaned)
        if (mode === 'paste') {
          void deliverPaste(cleaned)
          return true
        }
        if (mode === 'copy') {
          void deliverCopy(cleaned)
          return true
        }
        setTimeout(() => textareaRef.current?.focus(), 0)
        return true
      },
    })
  }, [speechBridge, prefs.dictationLanguage, deliverPaste, deliverCopy])

  const finishRecording = useCallback((mode: 'paste' | 'copy' | 'review') => {
    finishModeRef.current = mode
    void dictationSession.finish()
  }, [])

  const cancelAndExit = useCallback(() => {
    if (dictationSession.read()?.scope === SCOPE) void dictationSession.cancel()
    if (openedDirectly) void bridge.dismiss()
    else back()
  }, [openedDirectly, bridge, back])

  // Auto-start recording as soon as status confirms the selected speech engine is ready.
  useEffect(() => {
    if (!ready || autoStartedRef.current) return
    autoStartedRef.current = true
    startRecording()
  }, [ready, startRecording])

  // Release microphone whenever the launcher hides or unmounts.
  useEffect(
    () => () => {
      if (dictationSession.read()?.scope === SCOPE) void dictationSession.cancel()
    },
    [],
  )

  // Pressing the global dictation hotkey a second time stops & pastes (or restarts if idle).
  useEffect(() => {
    if (!bridge.studio?.onDictationToggle) return
    return bridge.studio.onDictationToggle(() => {
      const current = dictationSession.read()
      if (current?.scope === SCOPE && current.phase === 'starting') {
        void dictationSession.cancel()
        return
      }
      if (current?.scope === SCOPE && current.phase === 'recording') {
        finishRecording(autoPasteRef.current ? 'paste' : 'review')
        return
      }
      if (!current || (current.scope === SCOPE && current.phase === 'error')) {
        if (ready) startRecording()
      }
    })
  }, [bridge.studio, ready, finishRecording, startRecording])

  const useAppleSpeech = () => {
    autoStartedRef.current = false
    updateAppPreferences({ dictationProvider: 'apple', dictationEnabled: true })
  }

  const installModel = async () => {
    const rawBridge = desktopDictationBridge('nemotron', activeModel.id)
    if (!rawBridge) return
    setActionError('')
    setInstalling(true)
    try {
      await rawBridge.install(downloadId, activeModel.id)
      updateAppPreferences({ dictationProvider: 'nemotron', dictationEnabled: true })
      autoStartedRef.current = false
      await refreshStatus()
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setInstalling(false)
    }
  }

  const cleanupTranscript = async () => {
    const text = transcript.trim()
    if (!text || !activeProfile || cleaning) return
    setCleaning(true)
    setActionError('')
    try {
      const result = await createRuntimeClient(activeProfile.connection).request(
        '/api/tasks/dictation/cleanup',
        { text },
        cleanedDictationSchema,
      )
      if (result.text.trim()) {
        setRawTranscript((prev) => prev ?? text)
        setTranscript(result.text.trim())
      }
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setCleaning(false)
    }
  }

  const engineLabel = prefs.dictationProvider === 'apple' ? 'Apple Speech' : activeModel.name
  const wordCount = useMemo(() => {
    const words = transcript.trim().split(/\s+/).filter(Boolean)
    return words.length
  }, [transcript])
  const downloading = installing || status?.downloading === true

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      cancelAndExit()
      return
    }
    if (isRecording) {
      if (event.key === 'Enter' && event.altKey && !event.ctrlKey && !event.metaKey) {
        event.preventDefault()
        finishRecording('copy')
        return
      }
      if (
        event.key === 'Enter' &&
        !event.shiftKey &&
        !event.altKey &&
        !event.ctrlKey &&
        !event.metaKey
      ) {
        event.preventDefault()
        finishRecording(autoPaste ? 'paste' : 'review')
        return
      }
    }
  }

  if (hudMode) {
    const hudPlaceholder = isStarting
      ? 'Starting…'
      : isTranscribing
        ? 'Transcribing…'
        : pasting
          ? 'Pasting…'
          : 'Listening…'
    return (
      <div
        data-dictation-hud=""
        tabIndex={-1}
        className="group relative flex h-full w-full flex-col justify-center overflow-hidden px-3.5 py-2 outline-none"
        onMouseEnter={() => setHudHovered(true)}
        onMouseLeave={() => setHudHovered(false)}
        onKeyDown={handleKeyDown}
      >
        <div
          className={
            'flex min-h-0 flex-1 flex-col items-center justify-center gap-1.5 transition-transform duration-150 ' +
            (hudHovered ? '-translate-y-2.5' : '')
          }
        >
          <div className="flex shrink-0 items-center justify-center gap-2">
            {isTranscribing || pasting || isStarting ? (
              <LoaderCircle size={13} className="animate-spin text-ink-secondary" />
            ) : (
              <StatusDot tone="danger" size="sm" pulse={isRecording} />
            )}
            <LiveDictationWaveform active={isRecording} size="sm" />
          </div>
          <div
            ref={liveScrollRef}
            aria-live="polite"
            className="max-h-10 w-full overflow-y-auto text-center text-control leading-snug text-ink-primary"
          >
            {liveText ? (
              <span>{liveText}</span>
            ) : (
              <span className="text-xs text-ink-tertiary">{hudPlaceholder}</span>
            )}
          </div>
        </div>

        <div
          data-dictation-hud-controls=""
          aria-hidden={!hudHovered}
          className={
            'absolute inset-x-0 bottom-0 flex h-8 items-center justify-between gap-1 border-t border-border-hairline/80 bg-[var(--surface-overlay-effective)]/95 px-2.5 backdrop-blur-md transition-opacity duration-150 ' +
            (hudHovered
              ? 'pointer-events-auto opacity-100'
              : 'pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100')
          }
        >
          <div className="flex min-w-0 items-center gap-1">
            {!openedDirectly && (
              <Button
                size="icon-xs"
                aria-label="Back to launcher"
                variant="ghost"
                onClick={() => {
                  if (dictationSession.read()?.scope === SCOPE) void dictationSession.cancel()
                  back()
                }}
              >
                <ArrowLeft size={12} />
              </Button>
            )}
            {isRecording ? (
              <>
                <span className="px-1 font-mono text-micro tabular-nums text-status-danger">
                  {formatElapsed(elapsed)}
                </span>
                <Button
                  size="xs"
                  className="h-6 gap-1 px-2 text-micro"
                  onClick={() => finishRecording(autoPaste ? 'paste' : 'review')}
                >
                  <Square size={10} />
                  {autoPaste ? 'Paste' : uiText('Stop')}
                </Button>
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label="Stop and copy"
                  title="Stop & Copy"
                  onClick={() => finishRecording('copy')}
                >
                  <Copy size={12} />
                </Button>
                {autoPaste && (
                  <Button
                    size="xs"
                    variant="ghost"
                    className="h-6 px-1.5 text-micro text-ink-secondary"
                    onClick={() => finishRecording('review')}
                  >
                    {uiText('Review')}
                  </Button>
                )}
              </>
            ) : (
              <Button
                size="xs"
                variant="ghost"
                className="h-6 px-2 text-micro"
                onClick={cancelAndExit}
              >
                {uiText('Cancel')}
              </Button>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              role="switch"
              aria-checked={autoPaste}
              aria-pressed={autoPaste}
              aria-label={`Auto-paste ${autoPaste ? 'on' : 'off'}`}
              title={`Auto-paste ${autoPaste ? 'on' : 'off'}`}
              onClick={() => onAutoPasteChange(!autoPaste)}
              className={
                'inline-flex h-6 items-center gap-1 rounded-[var(--radius-control)] px-1.5 text-micro transition-colors ' +
                (autoPaste
                  ? 'bg-surface-l2 text-ink-primary'
                  : 'text-ink-tertiary hover:bg-surface-l2/60 hover:text-ink-secondary')
              }
            >
              <ClipboardPaste size={11} />
              <span>{autoPaste ? 'Auto-paste' : uiText('Manual')}</span>
            </button>
            <Button
              size="icon-xs"
              aria-label="Close dictation"
              variant="ghost"
              onClick={cancelAndExit}
            >
              <X size={13} />
            </Button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="flex h-full flex-col" onKeyDown={handleKeyDown}>
      <header className={LAUNCHER_HEADER_BAR}>
        <Button
          size="icon-sm"
          aria-label="Back to launcher"
          variant="ghost"
          onClick={() => {
            if (dictationSession.read()?.scope === SCOPE) void dictationSession.cancel()
            back()
          }}
        >
          <ArrowLeft size={15} />
        </Button>
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <Mic size={13} className="shrink-0 text-ink-secondary" aria-hidden="true" />
          <h2 className="truncate text-control font-semibold tracking-[-0.01em] text-ink-primary">
            Dictation
          </h2>
          {appContext?.app && (
            <span className="hidden truncate text-micro text-ink-tertiary sm:inline">
              · {appContext.app}
            </span>
          )}
        </div>
        <div className="flex min-w-0 shrink items-center gap-1">
          {prefs.dictationProvider !== 'apple' && (
            <ChoicePicker
              aria-label={uiText('Speech model')}
              className="h-7 max-w-[140px] px-2 text-micro"
              value={activeModel.id}
              disabled={isBusy || downloading}
              onValueChange={(value) => {
                autoStartedRef.current = false
                updateAppPreferences({ dictationModelId: decode(dictationModelIdSchema, value) })
              }}
            >
              {dictationModelList.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {status?.installedModels?.includes(entry.id)
                    ? `${entry.name} ✓`
                    : `${entry.name} (${entry.sizeLabel})`}
                </option>
              ))}
            </ChoicePicker>
          )}
          <ChoicePicker
            aria-label={uiText('Dictation language')}
            className="h-7 max-w-[92px] px-2 text-micro"
            value={prefs.dictationLanguage}
            disabled={isBusy}
            onValueChange={(value) => {
              updateAppPreferences({ dictationLanguage: decode(dictationLanguageSchema, value) })
            }}
          >
            {dictationLanguages.map(([code, label]) => (
              <option key={code} value={code}>
                {label}
              </option>
            ))}
          </ChoicePicker>
          <Button
            size="icon-sm"
            aria-label="Close dictation"
            variant="ghost"
            className="shrink-0"
            onClick={cancelAndExit}
          >
            <X size={15} />
          </Button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-auto bg-surface-l0/35 p-3">
        {!speechBridge ? (
          <div
            className={`flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center ${LAUNCHER_MODULE_CARD}`}
          >
            <Mic size={24} className="text-ink-tertiary" />
            <div className="space-y-1">
              <p className="text-sm font-medium text-ink-primary">Desktop dictation unavailable</p>
              <p className="max-w-sm text-xs text-ink-secondary">
                Open Dovo Studio on desktop to dictate system-wide or inside the launcher.
              </p>
            </div>
          </div>
        ) : otherSessionRunning ? (
          <div
            className={`flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center ${LAUNCHER_MODULE_CARD}`}
          >
            <Mic size={24} className="text-status-danger" />
            <p className="text-xs text-ink-secondary">
              Another dictation session is active ({session.title}). Stop it first to dictate here.
            </p>
            <Button size="sm" variant="outline" onClick={() => void dictationSession.cancel()}>
              Stop other dictation
            </Button>
          </div>
        ) : status && !ready ? (
          <div
            className={`flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center ${LAUNCHER_MODULE_CARD}`}
          >
            <span className="flex size-12 items-center justify-center rounded-[var(--radius-card)] border border-status-danger-border bg-status-danger-soft text-status-danger">
              <Mic size={22} />
            </span>
            <div className="space-y-1">
              <p className="text-sm font-semibold text-ink-primary">Set up local dictation</p>
              <p className="max-w-sm text-xs text-ink-secondary">
                Speech runs privately on your computer — works in the launcher and system-wide from
                any app.
              </p>
            </div>
            {downloading ? (
              <div className="w-full max-w-xs space-y-2">
                <div className="flex items-center justify-between text-micro text-ink-secondary">
                  <span>
                    Downloading{' '}
                    {resolveDictationModel(status.downloadingModelId ?? activeModel.id).name}…
                  </span>
                  <span className="font-mono tabular-nums">
                    {dictationDownloadProgress(
                      status.downloaded,
                      status.downloadingModelId ?? activeModel.id,
                    )}
                    %
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-l3">
                  <div
                    className="h-full rounded-full bg-ink-accent transition-[width] duration-200"
                    style={{
                      width: `${dictationDownloadProgress(
                        status.downloaded,
                        status.downloadingModelId ?? activeModel.id,
                      )}%`,
                    }}
                  />
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-center gap-2">
                {status.appleSpeech && (
                  <Button size="sm" onClick={useAppleSpeech}>
                    <Mic size={13} /> Use Apple Speech
                  </Button>
                )}
                {status.engine && (
                  <Button
                    size="sm"
                    variant={status.appleSpeech ? 'outline' : 'default'}
                    onClick={() => void installModel()}
                  >
                    <Download size={13} /> Download {activeModel.name} ({activeModel.sizeLabel})
                  </Button>
                )}
                {!status.appleSpeech && !status.engine && (
                  <p className="max-w-sm text-xs text-status-danger">
                    The local speech engine binary is missing. Reinstall Dovo Studio or run{' '}
                    <code className="font-mono">pnpm prepare:dictation</code>.
                  </p>
                )}
              </div>
            )}
          </div>
        ) : (
          <>
            <div className={`p-3 ${LAUNCHER_MODULE_CARD}`}>
              <div className="mb-2 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs">
                  <span className="font-medium text-ink-primary">
                    {pasting
                      ? 'Pasting into active app…'
                      : transcript
                        ? 'Transcript ready'
                        : 'Ready to dictate'}
                  </span>
                  <Badge variant="secondary" className="px-1.5 py-0 text-micro font-normal">
                    {engineLabel}
                  </Badge>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={autoPaste}
                  aria-pressed={autoPaste}
                  onClick={() => onAutoPasteChange(!autoPaste)}
                  className="studio-filter-chip inline-flex items-center gap-1.5 text-ink-secondary aria-pressed:text-ink-primary"
                >
                  <ClipboardPaste size={11} />
                  Auto-paste {autoPaste ? 'on' : 'off'}
                </button>
              </div>

              <div className="space-y-1.5">
                <textarea
                  ref={textareaRef}
                  aria-label="Dictated text"
                  placeholder="Press Record or your dictation hotkey to start speaking…"
                  rows={3}
                  className="w-full resize-none rounded-[var(--radius-inner)] border border-border-default bg-surface-inset p-2.5 text-sm leading-relaxed text-ink-primary placeholder:text-ink-tertiary focus-visible:border-border-focus focus-visible:outline-none"
                  value={transcript}
                  onChange={(event) => setTranscript(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing) return
                    if (
                      event.key === 'Enter' &&
                      (event.metaKey || event.ctrlKey) &&
                      transcript.trim()
                    ) {
                      event.preventDefault()
                      void deliverPaste(transcript)
                      return
                    }
                    if (
                      event.key === 'Enter' &&
                      event.altKey &&
                      !event.metaKey &&
                      !event.ctrlKey &&
                      transcript.trim()
                    ) {
                      event.preventDefault()
                      void deliverCopy(transcript)
                    }
                  }}
                />
                {transcript.trim() && (
                  <div className="flex items-center justify-between text-micro text-ink-tertiary">
                    <span>
                      {wordCount} {wordCount === 1 ? 'word' : 'words'} · {transcript.trim().length}{' '}
                      chars
                    </span>
                    {rawTranscript !== null && (
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 text-ink-secondary hover:text-ink-primary"
                        onClick={() => {
                          setTranscript(rawTranscript)
                          setRawTranscript(null)
                        }}
                      >
                        <RotateCcw size={11} /> Undo AI cleanup
                      </button>
                    )}
                  </div>
                )}
              </div>

              <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                {isRecording ? (
                  <>
                    <Button
                      size="sm"
                      className="gap-1.5"
                      onClick={() => finishRecording(autoPaste ? 'paste' : 'review')}
                    >
                      <Square size={12} />
                      {autoPaste ? 'Stop & Paste' : 'Stop & Review'}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="gap-1.5"
                      onClick={() => finishRecording('copy')}
                    >
                      <Copy size={12} />
                      Stop & Copy
                    </Button>
                    {autoPaste && (
                      <Button size="sm" variant="ghost" onClick={() => finishRecording('review')}>
                        Review first
                      </Button>
                    )}
                    <Button size="sm" variant="ghost" onClick={cancelAndExit}>
                      {uiText('Cancel')}
                    </Button>
                  </>
                ) : isBusy ? (
                  <Button size="sm" variant="outline" onClick={cancelAndExit}>
                    {uiText('Cancel')}
                  </Button>
                ) : (
                  <>
                    {transcript.trim() && (
                      <>
                        <Button
                          size="sm"
                          className="gap-1.5"
                          disabled={pasting}
                          onClick={() => void deliverPaste(transcript)}
                        >
                          <ClipboardPaste size={13} />
                          Paste into app
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="gap-1.5"
                          onClick={() => void deliverCopy(transcript)}
                        >
                          {copiedNotice ? <Check size={13} /> : <Copy size={13} />}
                          {uiText('Copy')}
                        </Button>
                        {activeProfile && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="gap-1.5"
                            disabled={cleaning}
                            onClick={() => void cleanupTranscript()}
                          >
                            {cleaning ? (
                              <LoaderCircle size={13} className="animate-spin" />
                            ) : (
                              <Wand2 size={13} />
                            )}
                            Clean up
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="ghost"
                          className="gap-1.5"
                          onClick={() => onAskAi(transcript.trim())}
                        >
                          <Sparkles size={13} />
                          Quick AI
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="gap-1.5"
                          onClick={() => onStartThread(transcript.trim())}
                        >
                          <MessageSquarePlus size={13} />
                          {uiText('Thread')}
                        </Button>
                      </>
                    )}
                    <Button
                      size="sm"
                      variant={transcript.trim() ? 'ghost' : 'default'}
                      className="gap-1.5"
                      onClick={startRecording}
                    >
                      <Mic size={13} />
                      {transcript.trim() ? 'Dictate again' : 'Start dictating'}
                    </Button>
                  </>
                )}
              </div>
            </div>

            {(sessionError || statusError || actionError) && (
              <p
                role="alert"
                className="rounded-[var(--radius-control)] border border-status-danger-border bg-status-danger-soft px-3 py-2 text-xs text-status-danger"
              >
                {sessionError || actionError || statusError}
              </p>
            )}
          </>
        )}
      </div>

      <footer className={LAUNCHER_FOOTER_BAR}>
        <div className="flex flex-wrap items-center gap-3">
          {isRecording ? (
            <>
              <span className="inline-flex items-center gap-1">
                {autoPaste ? 'Paste' : uiText('Review')} <Kbd>↵</Kbd>
              </span>
              <span className="inline-flex items-center gap-1">
                {uiText('Copy')} <Kbd>{mac ? '⌥↵' : 'Alt+↵'}</Kbd>
              </span>
              {hotkeyShortcut && (
                <span className="inline-flex items-center gap-1">
                  Toggle <Kbd>{hotkeyShortcut}</Kbd>
                </span>
              )}
              <span className="inline-flex items-center gap-1">
                {uiText('Cancel')} <Kbd>Esc</Kbd>
              </span>
            </>
          ) : (
            <>
              <span className="inline-flex items-center gap-1">
                Paste <Kbd>{mac ? '⌘↵' : 'Ctrl+↵'}</Kbd>
              </span>
              <span className="inline-flex items-center gap-1">
                {uiText('Copy')} <Kbd>{mac ? '⌥↵' : 'Alt+↵'}</Kbd>
              </span>
              <span className="inline-flex items-center gap-1">
                {uiText('Close')} <Kbd>Esc</Kbd>
              </span>
            </>
          )}
        </div>
        <span className="shrink-0 text-micro opacity-80">On-device speech</span>
      </footer>
    </div>
  )
}
