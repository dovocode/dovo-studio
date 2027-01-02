import { useState } from 'react'
import { directorIsQuiet, isDirector } from '@dovo/protocol'
import type { Task } from '@dovo/studio-core'
import { resolveDirectorStatus } from '@dovo/studio-core/directors'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button, cn } from '@dovo/studio-ui'
import { BellOff, Compass, LoaderCircle } from 'lucide-react'
import { directorV2Supported, setDirectorQuiet } from '../captains/captain-actions'
import { taskActionClient, useTaskActionStore } from '../list/task-row-actions'
import { DirectorActivityToggle } from './director-update-chip'
import { useDirectorCrew } from './use-director-crew'

const tones = {
  active: 'text-foreground',
  attention: 'text-status-warning',
  danger: 'text-status-error',
  calm: 'text-muted-foreground',
} as const

/** The last line of a Director conversation: what it does now, and how much of it to show. */
export function DirectorStatusLine({
  task,
  activityShown,
  onActivityShown,
}: {
  task: Task
  activityShown: boolean
  onActivityShown: (shown: boolean) => void
}) {
  const uiText = useInterfaceText()
  const store = useTaskActionStore()
  const { roster, snapshot, connected, active } = useDirectorCrew(task)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (!isDirector(task)) return null
  const status = resolveDirectorStatus(task, roster.counts, uiText)
  const quiet = directorIsQuiet(task)
  const toggleQuiet = async () => {
    if (busy || !active) return
    setBusy(true)
    setError('')
    try {
      await setDirectorQuiet(taskActionClient(store, active), {
        taskId: task.id,
        action: quiet ? 'reopen' : 'quiet',
      })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }
  const text = status?.text ?? uiText('Director ready')
  const Icon = task.status === 'running' ? LoaderCircle : Compass
  return (
    <div data-director-status={status?.source ?? 'ready'} className="space-y-1 text-xs">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Icon
          aria-hidden="true"
          className={cn(
            'size-3.5 shrink-0',
            task.status === 'running'
              ? 'animate-spin text-primary motion-reduce:animate-none'
              : tones[status?.tone ?? 'calm'],
          )}
        />
        {status?.source === 'unanswered' ? (
          <button
            type="button"
            className={cn('min-w-0 flex-1 text-left hover:underline', tones.attention)}
            onClick={() => onActivityShown(true)}
          >
            {text}
          </button>
        ) : (
          <p
            role="status"
            className={cn('min-w-0 flex-1 break-words', tones[status?.tone ?? 'calm'])}
          >
            {text}
          </p>
        )}
        <div className="flex shrink-0 items-center">
          <DirectorActivityToggle shown={activityShown} onChange={onActivityShown} />
          {directorV2Supported(snapshot) && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 gap-1.5 px-2 text-micro text-muted-foreground hover:text-foreground"
              aria-pressed={quiet}
              aria-label={quiet ? uiText('Reopen Director updates') : uiText('Quiet Director')}
              disabled={busy || !connected}
              onClick={() => void toggleQuiet()}
            >
              <BellOff className="size-3.5" aria-hidden="true" />
              {quiet ? uiText('Quiet · Reopen') : uiText('Quiet')}
            </Button>
          )}
        </div>
      </div>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
