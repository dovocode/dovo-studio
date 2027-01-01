import { useState, type ReactNode } from 'react'
import type { FleetResult } from '@dovo/studio-core/fleet-client'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import type { FleetRead } from '@dovo/studio-core/use-fleet'
import { Button, Card, Disclosure } from '@dovo/studio-ui'

/** A closed section with its live count. Settings search and the page index find it by `label`. */
export function ToolSection({
  id,
  label,
  count,
  onOpen,
  children,
}: {
  id?: string
  label: string
  count?: number
  onOpen?: () => void
  children: ReactNode
}) {
  return (
    <Disclosure
      id={id}
      className="studio-settings-group"
      data-setting-label={label}
      title={count ? `${label} (${count})` : label}
      onToggle={(event) => {
        if (event.currentTarget.open) onOpen?.()
      }}
    >
      <Card
        asChild
        className="studio-settings-card divide-y divide-border-hairline overflow-hidden p-0"
      >
        <div>{children}</div>
      </Card>
    </Disclosure>
  )
}

/** The old version, error, loading and saved states of one read. */
export function ToolRead<T>({
  read,
  children,
}: {
  read: FleetRead<T>
  children: (data: T) => ReactNode
}) {
  const uiText = useInterfaceText()
  if (read.unavailable)
    return (
      <p role="status" className="text-xs text-muted-foreground">
        {read.unavailable}
      </p>
    )
  return (
    <>
      {read.error && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-xs text-destructive">
          <span className="min-w-0 flex-1 break-words">{read.error}</span>
          <Button size="sm" variant="outline" onClick={read.reload}>
            {uiText('Try again')}
          </Button>
        </div>
      )}
      {read.data !== undefined
        ? children(read.data)
        : !read.error && (
            <p role="status" className="text-xs text-muted-foreground">
              {uiText(read.loading ? 'Loading…' : 'Connect to this computer to load this.')}
            </p>
          )}
    </>
  )
}

export function ToolError({ message }: { message: string }) {
  return message ? (
    <p role="alert" className="break-words text-xs text-destructive">
      {message}
    </p>
  ) : null
}

/** One busy and error state for the commands of a section. `run` answers whether it succeeded. */
export function useToolAction() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const run = async <T,>(
    request: () => Promise<FleetResult<T>>,
    onReady?: (data: T) => unknown,
  ) => {
    setBusy(true)
    setError('')
    try {
      const result = await request()
      if (result.status === 'unavailable') {
        setError(result.message)
        return false
      }
      await onReady?.(result.data)
      return true
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
      return false
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, run }
}
