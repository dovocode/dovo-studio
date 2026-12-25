import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'
import { Mic, Square } from 'lucide-react'
import { desktopDictationBridge } from '@dovo/protocol'
import { dictationSession, recordDictation } from '@dovo/studio-core/dictation-session'
import { useAppPreferences } from '@dovo/studio-core'
import { Button } from '@dovo/studio-ui'
import { LiveDictationWaveform } from '@dovo/studio-ui/dictation-waveform'
export function LauncherVoice({
  onText,
  disarm,
  disabled,
  onDictationToggle,
}: {
  onText: (text: string) => void
  disarm: () => void
  disabled: boolean
  onDictationToggle?: (receive: () => void) => () => void
}) {
  const uiText = useInterfaceText()

  const prefs = useAppPreferences()
  const bridge = desktopDictationBridge(prefs.dictationProvider, prefs.dictationModelId)
  const state = useSyncExternalStore(dictationSession.subscribe, dictationSession.read)
  const accept = useRef(onText)
  accept.current = onText
  const scope = 'quick-ai'
  const own = state?.scope === scope
  const toggle = useCallback(() => {
    if (!bridge || disabled) return
    const current = dictationSession.read()
    if (current?.scope === scope && current.phase === 'recording') {
      void dictationSession.finish()
      return
    }
    if (current) return
    disarm()
    void dictationSession.start({
      scope,
      taskId: scope,
      transient: true,
      title: 'Quick AI',
      bridge,
      language: prefs.dictationLanguage,
      capture: recordDictation,
      accept(text) {
        accept.current(text)
        return true
      },
    })
  }, [bridge, disabled, disarm, prefs.dictationLanguage])
  useEffect(() => {
    if (!onDictationToggle) return
    return onDictationToggle(toggle)
  }, [onDictationToggle, toggle])
  useEffect(
    () => () => {
      if (dictationSession.read()?.scope === scope) void dictationSession.cancel()
    },
    [],
  )
  if (!bridge) return null
  if (own && state?.phase === 'error')
    return (
      <Button size="sm" title={state.error} onClick={() => dictationSession.clear()}>
        Dismiss mic error
      </Button>
    )
  return (
    <Button
      size="sm"
      variant="outline"
      className={
        own && state?.phase === 'recording'
          ? 'border-status-danger-border bg-status-danger-soft text-status-danger'
          : undefined
      }
      aria-label={own && state ? uiText('Finish dictation') : 'Dictate question'}
      title={own && state?.preview ? state.preview : 'Dictate a question'}
      disabled={disabled || (!!state && !(own && state.phase === 'recording'))}
      onClick={toggle}
    >
      {own && state?.phase === 'recording' ? (
        <span className="inline-flex items-center gap-1.5">
          <LiveDictationWaveform active size="xs" />
          <Square size={12} />
        </span>
      ) : own && state ? (
        <Square size={14} />
      ) : (
        <Mic size={14} />
      )}
    </Button>
  )
}
