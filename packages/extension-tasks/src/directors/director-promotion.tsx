import { useState } from 'react'
import { isDirector, type Task } from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button } from '@dovo/studio-ui'
import { Compass } from 'lucide-react'
import type { CaptainRequestClient } from '../captains/captain-actions'
import { useToggleCaptainMode } from '../captains/use-toggle-captain-mode'

/** Turns an ordinary thread into a Director. A Director gets the way to its own settings instead. */
export function DirectorPromotion({
  task,
  request,
  connected,
  onOpenDirector,
}: {
  task: Task
  request: CaptainRequestClient['request']
  connected: boolean
  onOpenDirector: () => void
}) {
  const uiText = useInterfaceText()
  const [error, setError] = useState('')
  const { busy, toggle } = useToggleCaptainMode(task, { request }, setError)
  const director = isDirector(task)
  return (
    <section
      aria-label={uiText('Director')}
      data-director-promotion={director ? 'active' : 'available'}
      className="flex flex-wrap items-center gap-2 p-1 text-xs"
    >
      <Compass className="size-3.5 shrink-0 self-start text-primary" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="text-foreground">{uiText('Director')}</p>
        <p className="text-micro text-muted-foreground">
          {director
            ? uiText('This thread runs its crew and watches threads.')
            : task.captain
              ? uiText('Saved rules and watched threads come back with the promotion.')
              : uiText('Plans the work, starts crew threads, and watches others.')}
        </p>
      </div>
      {director ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-7 px-2 text-micro"
          onClick={onOpenDirector}
        >
          {uiText('Crew and settings')}
        </Button>
      ) : (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-7 px-2 text-micro"
          aria-label={uiText('Promote to Director')}
          disabled={busy || !connected}
          onClick={() => void toggle()}
        >
          {busy ? uiText('Saving…') : uiText('Promote')}
        </Button>
      )}
      {error && (
        <p role="alert" className="w-full break-words text-micro text-destructive">
          {error}
        </p>
      )}
    </section>
  )
}
