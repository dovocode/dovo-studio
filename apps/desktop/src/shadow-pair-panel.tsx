import { useEffect, useRef, useState } from 'react'
import { desktopDictationBridge } from '@dovo/protocol'
import { useStudioHost } from '@dovo/studio-core'
import { recordDictation } from '@dovo/studio-core/dictation-session'
import { Button } from '@dovo/studio-ui'
import { sensitiveFields, shadowPair, type ShadowState } from '../electron/shadow-pair'

export function ShadowPairPanel() {
  const { registerCommand } = useStudioHost()
  const [open, setOpen] = useState(false)
  const [state, setState] = useState<ShadowState>({ phase: 'idle' })
  const badge = useRef<HTMLElement>(null)
  const [pair] = useState(() => {
    const speech = desktopDictationBridge()
    if (!speech) return
    return shadowPair({
      speech,
      record: recordDictation,
      safeToRecord: () =>
        !!badge.current?.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
        document.hasFocus() &&
        !document.hidden &&
        !document.querySelector(sensitiveFields),
      readAlert: async (signal) => {
        const cancel = () => {
          void window.dovo.shadowPairOcr(false).catch(console.error)
        }
        signal.addEventListener('abort', cancel, { once: true })
        try {
          return await window.dovo.shadowPairOcr(true)
        } finally {
          signal.removeEventListener('abort', cancel)
        }
      },
      publish: setState,
    })
  })
  useEffect(
    () =>
      registerCommand({
        id: 'studio.shadow-pair',
        title: 'Shadow Pair Mode · Narrate a bug',
        aliases: ['screen', 'local', 'Whisper', 'OCR'],
        run: () => setOpen(true),
      }),
    [registerCommand],
  )
  useEffect(() => {
    if (!open || !pair) return
    const discard = () => pair.cancel('Recording discarded because Studio lost focus.')
    const guard = () => {
      if (document.querySelector(sensitiveFields))
        pair.cancel('Recording discarded to protect sensitive fields.')
    }
    const observer = new MutationObserver(guard)
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['type', 'autocomplete', 'data-sensitive'],
    })
    window.addEventListener('blur', discard)
    window.addEventListener('pagehide', discard)
    return () => {
      observer.disconnect()
      window.removeEventListener('blur', discard)
      window.removeEventListener('pagehide', discard)
      pair.cancel()
    }
  }, [open, pair])
  if (!open) return null
  const close = () => {
    pair?.cancel()
    setState({ phase: 'idle' })
    setOpen(false)
  }
  return (
    <aside
      ref={badge}
      data-shadow-pair={state.phase}
      aria-label="Shadow Pair Mode"
      className="fixed top-12 right-4 z-[100] max-h-[calc(100dvh-4rem)] w-80 max-w-[calc(100vw-2rem)] space-y-3 overflow-y-auto overscroll-contain rounded-xl border bg-popover p-4 text-sm text-popover-foreground shadow-lg"
    >
      <strong role="status" className="flex items-center gap-2">
        {state.phase === 'recording' && <span className="size-2 rounded-full bg-destructive" />}
        Shadow Pair ·{' '}
        {state.phase === 'recording'
          ? 'Recording locally'
          : state.phase === 'starting'
            ? 'Starting Whisper'
            : state.phase === 'finishing'
              ? 'Transcribing'
              : state.phase === 'review'
                ? 'Read-only review'
                : 'Off'}
      </strong>
      {!pair ? (
        <p>Local dictation is unavailable.</p>
      ) : state.phase === 'review' ? (
        <div className="max-h-[min(16rem,40dvh)] space-y-2 overflow-y-auto overscroll-contain whitespace-pre-wrap break-words">
          <p>{state.investigation.narration || 'No narration to show.'}</p>
          <strong>Visible errors</strong>
          <p>{state.investigation.observations.join('\n') || 'No error alerts captured.'}</p>
        </div>
      ) : state.phase === 'error' ? (
        <p>{state.message}</p>
      ) : (
        <p>
          Use your microphone and read visible Studio error alerts for up to 60 seconds. Keep Studio
          focused. Leave passwords out of your narration. Nothing is sent to an agent.
        </p>
      )}
      <div className="flex gap-2">
        {pair &&
          (state.phase === 'idle' || state.phase === 'error' || state.phase === 'review') && (
            <Button size="sm" onClick={() => void pair.start()}>
              Start recording
            </Button>
          )}
        {state.phase === 'recording' && (
          <Button size="sm" onClick={() => void pair?.stop()}>
            Stop and review
          </Button>
        )}
        <Button size="sm" variant="outline" onClick={close}>
          {state.phase === 'idle' || state.phase === 'error' ? 'Close' : 'Discard'}
        </Button>
      </div>
    </aside>
  )
}
