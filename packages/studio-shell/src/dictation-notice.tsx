import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useSyncExternalStore } from 'react'
import { useAppPreferences, useStudioHost } from '@dovo/studio-core'
import { dictationSession } from '@dovo/studio-core/dictation-session'
import { Button } from '@dovo/studio-ui'
import { LiveDictationWaveform } from '@dovo/studio-ui/dictation-waveform'
export function DictationNotice() {
  const uiText = useInterfaceText()

  const active = useSyncExternalStore(
    dictationSession.subscribe,
    dictationSession.read,
    dictationSession.read,
  )
  const session = useSyncExternalStore(
    dictationSession.subscribe,
    dictationSession.readBackground,
    dictationSession.readBackground,
  )
  const host = useStudioHost()
  const preferences = useAppPreferences()
  useEffect(() => {
    if (active && !active.remote && !preferences.dictationEnabled) void dictationSession.cancel()
  }, [!!active, active?.remote, preferences.dictationEnabled])
  useEffect(() => {
    if (!active || active.transient) return
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        void dictationSession.cancel()
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [!!active, active?.transient])
  if (!session) return null
  return (
    <aside
      aria-label="Dictation"
      className="studio-menu-surface fixed bottom-4 right-4 z-50 w-80 space-y-2 rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-3 text-xs text-popover-foreground"
    >
      <div className="flex items-center justify-between gap-2">
        <p className="truncate font-medium">Dictation · {session.title}</p>
        {session.phase === 'recording' && (
          <LiveDictationWaveform active size="sm" className="shrink-0" />
        )}
      </div>
      <p role="status" aria-live="polite">
        {session.phase === 'starting'
          ? 'Loading speech model and opening microphone…'
          : session.phase === 'recording'
            ? 'Recording… Maximum 5 minutes. Escape cancels.'
            : session.phase === 'transcribing'
              ? 'Transcribing on the selected computer…'
              : session.phase === 'review'
                ? 'Return to the thread to review and insert the transcript.'
                : 'Recording stopped.'}
      </p>
      {session.error && <p role="alert">{session.error}</p>}
      {(session.transcript || session.preview) && (
        <textarea
          aria-label={session.transcript ? 'Dictation transcript' : 'Live dictation preview'}
          readOnly
          value={session.transcript || session.preview}
          className="max-h-40 w-full rounded border bg-background p-2"
        />
      )}
      <div className="flex flex-wrap gap-2">
        {session.phase === 'recording' && (
          <Button size="sm" onClick={() => void dictationSession.finish()}>
            {uiText('Stop dictation')}
          </Button>
        )}
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            host.navigate({
              viewId: 'tasks',
              entityId: session.taskId,
              threadConnection: {
                runtimeId: session.runtimeId ?? null,
                threadId: session.taskId,
                title: session.title,
              },
            })
          }
        >
          Return to thread
        </Button>
        <Button size="sm" variant="outline" onClick={() => void dictationSession.cancel()}>
          Cancel dictation
        </Button>
      </div>
    </aside>
  )
}
