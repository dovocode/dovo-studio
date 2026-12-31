import { RotateCw, X } from 'lucide-react'
import { IconButton } from '@dovo/studio-ui'

/** Reloads the page, or stops it while it loads. */
export function BrowserReloadButton({
  label,
  loading,
  disabled,
  hardReload,
  onReload,
  onStop,
}: {
  label: string
  loading: boolean
  disabled: boolean
  /** Shift+click can reload without the cache. */
  hardReload: boolean
  onReload: (options: { hard: boolean }) => void
  /** Missing when the computer that runs the page cannot stop a load. */
  onStop?: () => void
}) {
  const stop = loading ? onStop : undefined
  return (
    <IconButton
      type="button"
      label={stop ? 'Stop loading' : hardReload ? `${label} (Shift+click for hard reload)` : label}
      aria-label={stop ? 'Stop loading' : label}
      title={stop ? 'Stop loading' : undefined}
      className="shrink-0"
      aria-busy={loading && !stop}
      disabled={!stop && disabled}
      onClick={(event) => {
        if (!stop) onReload({ hard: hardReload && event.shiftKey })
        // The second click of a double click on Reload must not stop the load it started.
        else if (event.detail < 2) stop()
      }}
    >
      {stop ? (
        <X size={15} />
      ) : (
        <RotateCw size={15} className={loading ? 'motion-safe:animate-spin' : undefined} />
      )}
    </IconButton>
  )
}
