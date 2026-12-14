import { useEffect, useRef, useSyncExternalStore } from 'react'
import { Mic, Square } from 'lucide-react'
import { desktopDictationBridge } from '@dovo/protocol'
import { dictationSession, recordDictation } from '@dovo/studio-core/dictation-session'
import { useAppPreferences } from '@dovo/studio-core'
import { Button } from '@dovo/studio-ui'
export function LauncherVoice({
  onText,
  disarm,
  disabled,
}: {
  onText: (text: string) => void
  disarm: () => void
  disabled: boolean
}) {
  const prefs = useAppPreferences()
  const bridge = desktopDictationBridge(prefs.dictationProvider)
  const state = useSyncExternalStore(dictationSession.subscribe, dictationSession.read)
  const accept = useRef(onText)
  accept.current = onText
  const scope = 'quick-ai'
  useEffect(
    () => () => {
      if (dictationSession.read()?.scope === scope) void dictationSession.cancel()
    },
    [],
  )
  if (!bridge || !prefs.dictationEnabled) return null
  if (state?.phase === 'error')
    return (
      <Button size="sm" title={state.error} onClick={() => dictationSession.clear()}>
        Dismiss mic error
      </Button>
    )
  return (
    <Button
      size="sm"
      variant="outline"
      aria-label={state ? 'Finish dictation' : 'Dictate question'}
      title={state?.preview || 'Dictate a question'}
      disabled={disabled || (!!state && state.phase !== 'recording')}
      onClick={() => {
        if (state) {
          void dictationSession.finish()
          return
        }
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
      }}
    >
      {state ? <Square size={14} /> : <Mic size={14} />}
    </Button>
  )
}
