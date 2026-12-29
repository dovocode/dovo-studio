import type { ReactNode } from 'react'
import type { FleetRead } from '@dovo/studio-core/use-fleet'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button } from '@dovo/studio-ui'

/** One place for the old version, error, loading and saved states of a fleet read. */
export function ReadStatus<T>({
  state,
  children,
}: {
  state: FleetRead<T>
  children: (data: T) => ReactNode
}) {
  const uiText = useInterfaceText()
  if (state.unavailable)
    return (
      <p role="status" className="text-xs text-muted-foreground">
        {state.unavailable}
      </p>
    )
  return (
    <>
      {state.error && (
        <p role="alert" className="flex flex-wrap items-center gap-2 text-xs text-destructive">
          {state.error}
          <Button size="sm" variant="outline" onClick={state.reload}>
            {uiText('Try again')}
          </Button>
        </p>
      )}
      {state.data !== undefined
        ? children(state.data)
        : !state.error && (
            <p role="status" className="text-xs text-muted-foreground">
              {uiText(state.loading ? 'Loading…' : 'Connect to this computer to load this.')}
            </p>
          )}
    </>
  )
}
