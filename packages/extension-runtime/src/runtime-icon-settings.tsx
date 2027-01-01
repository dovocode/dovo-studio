import {
  runtimeIconChoices,
  runtimePreferencesSchema,
  runtimeReachability,
  type RuntimeOverview,
  type RuntimeIcon as IconName,
} from '@dovo/protocol'
import type { WorkspaceContextValue } from '@dovo/studio-core'
import { useApplicationState } from '@dovo/studio-core/state'
import { Button } from '@dovo/studio-ui'
import { RuntimeIcon } from '@dovo/studio-ui/runtime-icon'
import { useSelectedWorkspace } from './workspace-selector'

function selectIconSettingsWorkspace(store: WorkspaceContextValue) {
  return { readRuntime: store.readRuntime, refreshRuntime: store.refreshRuntime }
}

export function RuntimeIconSettings({ source }: { source: RuntimeOverview }) {
  const { readRuntime, refreshRuntime } = useSelectedWorkspace(selectIconSettingsWorkspace)
  const [busy, setBusy] = useApplicationState(false)
  const [error, setError] = useApplicationState('')
  const supported = source.snapshot?.runtimeIcon !== undefined
  const save = async (runtimeIcon: IconName) => {
    setBusy(true)
    setError('')
    try {
      await readRuntime(
        source.profile,
        '/api/runtime/preferences/save',
        { runtimeIcon },
        runtimePreferencesSchema,
      )
      await refreshRuntime(source.profile)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="space-y-2" aria-label="Computer icon">
      <h2 className="text-sm font-medium">Computer icon</h2>
      <p className="text-xs text-muted-foreground">
        Saved on this computer and shared with paired devices.
      </p>
      <div className="flex flex-wrap gap-2">
        {runtimeIconChoices.map(({ id, name }) => (
          <Button
            key={id}
            size="sm"
            variant={id === (source.snapshot?.runtimeIcon ?? 'desktop') ? 'secondary' : 'outline'}
            aria-pressed={id === (source.snapshot?.runtimeIcon ?? 'desktop')}
            disabled={busy || !source.connected || !supported}
            onClick={() => void save(id)}
          >
            <RuntimeIcon icon={id} className="size-4" />
            {name}
          </Button>
        ))}
      </div>
      {!supported && (
        <p role="status" className="text-xs text-muted-foreground">
          {source.connected && source.snapshot
            ? 'Update this runtime to customize its icon.'
            : runtimeReachability(source) === 'offline'
              ? 'Reconnect this computer to customize its icon.'
              : 'Connecting…'}
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </section>
  )
}
