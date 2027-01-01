import { errorText } from '@dovo/extension-tasks/error-text'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useId, useState } from 'react'
import {
  harnessPluginHarnessNames,
  harnessPluginStateSchema,
  type InstalledHarnessPlugin,
  type ResourceSettings,
} from '@dovo/protocol'
import { useSelectedWorkspace } from '../workspace-selector'
import {
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@dovo/studio-ui'

type Choice = 'inherit' | 'on' | 'off'

/** Saved plugin choices that are confirmed absent from a loaded installed-plugins list. */
export function missingPluginChoices(
  settings: ResourceSettings,
  installed: readonly InstalledHarnessPlugin[] | undefined,
): string[] {
  if (!installed) return []
  const installedIds = new Set(installed.map((plugin) => plugin.id))
  return [...new Set((settings.plugins ?? []).map((plugin) => plugin.name))].filter(
    (name) => !installedIds.has(name),
  )
}

/**
 * Turns installed agent plugins on or off at the selected scope, such as an organization. Each
 * choice overrides earlier scopes by plugin; Inherit removes the choice at this scope.
 */
export function PluginActivations({
  settings,
  inherited,
  scopeLabel,
  disabled,
  change,
}: {
  settings: ResourceSettings
  inherited?: ResourceSettings
  scopeLabel: string
  disabled: boolean
  change: (update: (value: ResourceSettings) => ResourceSettings) => Promise<void>
}) {
  const uiText = useInterfaceText()

  const { request, connected, supported } = useSelectedWorkspace((store) => ({
    request: store.request,
    connected: store.connected,
    supported: store.snapshot?.harnessPluginsSupported === true,
  }))
  const [installed, setInstalled] = useState<InstalledHarnessPlugin[]>()
  const [error, setError] = useState('')
  const headingId = useId()
  useEffect(() => {
    setInstalled(undefined)
    setError('')
    if (!supported || !connected) return
    let active = true
    void request('/api/agents/plugins', { action: 'list' }, harnessPluginStateSchema).then(
      (state) => {
        if (active) setInstalled(state.plugins)
      },
      (cause: unknown) => {
        if (active) setError(errorText(cause))
      },
    )
    return () => {
      active = false
    }
  }, [supported, connected, request])
  if (!supported) return null

  const here = new Map((settings.plugins ?? []).map((plugin) => [plugin.name, plugin.enabled]))
  const above = new Map((inherited?.plugins ?? []).map((plugin) => [plugin.name, plugin.enabled]))
  const missing = missingPluginChoices(settings, installed)
  const choose = (name: string, choice: Choice) =>
    change((value) => ({
      ...value,
      // Always send the list, so an empty list removes the last choice at this scope.
      plugins: [
        ...(value.plugins ?? []).filter((plugin) => plugin.name !== name),
        ...(choice === 'inherit' ? [] : [{ name, enabled: choice === 'on' }]),
      ],
    })).catch(() => {
      /* The view shows save errors above the resource lists. */
    })

  return (
    <section aria-labelledby={headingId} className="min-w-0">
      <div className="px-5 py-3">
        <h3 id={headingId} className="text-xs font-semibold text-foreground">
          {uiText('Agent plugins')}
        </h3>
        <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
          Turn installed Claude Code plugins on or off for {scopeLabel}. A choice here overrides the
          computer default and earlier levels. Install and review plugins in Studio extensions →
          Agent plugins.
        </p>
      </div>
      {error && (
        <p
          role="alert"
          className="border-t border-border-hairline px-5 py-2.5 text-xs text-destructive"
        >
          {error}
        </p>
      )}
      {!installed && !error && connected && (
        <p className="border-t border-border-hairline px-5 py-3 text-xs text-muted-foreground">
          {uiText('Loading installed plugins…')}
        </p>
      )}
      {installed && !installed.length && !missing.length && (
        <p className="border-t border-border-hairline px-5 py-3 text-xs text-muted-foreground">
          {uiText('No plugins installed on this computer.')}
        </p>
      )}
      <ul className="divide-y divide-border-hairline border-t border-border-hairline">
        {installed?.map((plugin) => {
          const own = here.get(plugin.id)
          const effective = own ?? above.get(plugin.id) ?? plugin.enabled
          const source =
            own !== undefined ? 'set here' : above.has(plugin.id) ? 'inherited' : 'computer default'
          return (
            <li key={plugin.id} className="flex flex-wrap items-center gap-2 px-5 py-3 text-xs">
              <div className="min-w-0 flex-1">
                <div className="font-medium">
                  {plugin.name} · {harnessPluginHarnessNames[plugin.harness]}
                </div>
                <div className="text-muted-foreground">
                  {plugin.harness === 'codex'
                    ? `${plugin.enabled ? 'On' : 'Off'} for the whole computer. Codex reads plugin settings only from its own configuration, so a project or organization cannot change it.`
                    : `${effective ? 'On' : 'Off'} (${source})`}
                </div>
              </div>
              {plugin.harness === 'claude' && (
                <Select
                  disabled={disabled}
                  value={own === undefined ? 'inherit' : own ? 'on' : 'off'}
                  onValueChange={(value) => void choose(plugin.id, value as Choice)}
                >
                  <SelectTrigger
                    aria-label={`${plugin.name} for ${scopeLabel}`}
                    className="w-28 text-xs"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="inherit">{uiText('Inherit')}</SelectItem>
                    <SelectItem value="on">{uiText('On')}</SelectItem>
                    <SelectItem value="off">{uiText('Off')}</SelectItem>
                  </SelectContent>
                </Select>
              )}
            </li>
          )
        })}
        {missing.map((name) => (
          <li key={name} className="flex flex-wrap items-center gap-2 px-5 py-3 text-xs">
            <div className="min-w-0 flex-1">
              <div className="font-medium">{name.split('@')[0]}</div>
              <div className="text-muted-foreground">
                {here.get(name) ? 'On' : 'Off'} here, but not installed on this computer. It has no
                effect until you install it.
              </div>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={disabled}
              onClick={() => void choose(name, 'inherit')}
            >
              Remove choice
            </Button>
          </li>
        ))}
      </ul>
    </section>
  )
}
