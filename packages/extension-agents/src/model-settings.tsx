import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useAppPreferences, updateAppPreferences } from '@dovo/studio-core'
import {
  Badge,
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@dovo/studio-ui'
import { useApplicationState } from '@dovo/studio-core/state'
import { responses, runtimeDefaultsSchema } from '@dovo/protocol'
import { useCallback, useEffect, useState } from 'react'
import {
  modelCatalogSchema,
  type Agent,
  type AgentDiscovery,
  type ModelCatalog,
} from '@dovo/studio-core'
import { ModelSettings as Fields } from '@dovo/studio-ui'
import { Zap } from 'lucide-react'
import { fastModels } from './fast-models'
import { useSelectedWorkspace } from './workspace-selector'

type PreferenceScope = 'server' | 'global'
const preferenceScopes: readonly { id: PreferenceScope; name: string }[] = [
  { id: 'server', name: 'This computer' },
  { id: 'global', name: 'All computers' },
]

export function ModelSettings({
  agent,
  onChange,
  defaultScope = 'server',
}: {
  agent: Agent
  onChange: (agent: Agent) => void
  defaultScope?: PreferenceScope
}) {
  const uiText = useInterfaceText()

  const { request, connected, defaults, refreshRuntimes } = useSelectedWorkspace((store) => ({
    request: store.request,
    connected: store.connected,
    defaults: store.snapshot?.defaults,
    refreshRuntimes: store.refreshRuntimes,
  }))
  const [discovered, setDiscovered] = useState<{
    provider: Agent['provider']
    catalog: ModelCatalog
  }>()
  const load = useCallback(
    async (input: AgentDiscovery) => {
      const catalog = await request('/api/agents/models', input, modelCatalogSchema)
      setDiscovered({ provider: input.provider, catalog })
      return catalog
    },
    [request],
  )
  const fast = discovered?.provider === agent.provider ? fastModels(discovered.catalog) : []
  const [scope, setScope] = useApplicationState<PreferenceScope>(defaultScope)
  useEffect(() => {
    setScope(defaultScope)
  }, [defaultScope, setScope])
  const [error, setError] = useApplicationState('')
  const [resetting, setResetting] = useApplicationState(false)
  const { globalModelPreferences, globalModelPreferencesUpdatedAt } = useAppPreferences()
  const globalPreferences =
    (defaults?.globalModelPreferencesUpdatedAt ?? 0) > globalModelPreferencesUpdatedAt
      ? (defaults?.globalModelPreferences ?? {})
      : (globalModelPreferences ?? defaults?.globalModelPreferences ?? {})
  return (
    <div className="grid">
      <Fields
        layout="settings"
        agent={agent}
        onChange={onChange}
        connected={connected}
        loadModels={load}
        preferences={scope === 'global' ? globalPreferences : defaults?.modelPreferences}
        onPreference={async (key, change) => {
          if (scope === 'global') {
            const nextPreferences = {
              ...globalPreferences,
              [key]: {
                favorite: change.favorite ?? globalPreferences[key]?.favorite ?? false,
                disabled: change.disabled ?? globalPreferences[key]?.disabled ?? false,
              },
            }
            const nextUpdatedAt = Math.max(
              Date.now(),
              globalModelPreferencesUpdatedAt + 1,
              (defaults?.globalModelPreferencesUpdatedAt ?? 0) + 1,
            )
            updateAppPreferences({
              globalModelPreferences: nextPreferences,
              globalModelPreferencesUpdatedAt: nextUpdatedAt,
            })
            if (connected) {
              await request(
                '/api/agents/presets/apply',
                {
                  presets: [],
                  modelPreferences: nextPreferences,
                  modelPreferencesUpdatedAt: nextUpdatedAt,
                },
                responses.ok,
              )
              if (defaults?.modelPreferenceOverrides?.[key])
                await request(
                  '/api/agents/models/preference',
                  { key, inherit: true },
                  runtimeDefaultsSchema,
                )
              await refreshRuntimes()
            }
            return
          }
          await request('/api/agents/models/preference', { key, ...change }, runtimeDefaultsSchema)
          await refreshRuntimes()
        }}
        preferenceScopeControls={
          <div className="grid gap-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="max-w-sm text-xs leading-relaxed text-muted-foreground">
                Favorites and hidden models apply to every profile. Save them for this computer
                only, or share them across all your computers.
              </p>
              <Select
                value={scope}
                onValueChange={(value) => {
                  const next = preferenceScopes.find((entry) => entry.id === value)
                  if (next) setScope(next.id)
                }}
              >
                <SelectTrigger aria-label={uiText('Model preference scope')} className="w-44">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {preferenceScopes.map((entry) => (
                    <SelectItem key={entry.id} value={entry.id}>
                      {entry.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {scope === 'server' && defaults?.globalModelPreferences && (
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/50 pt-3">
                <p className="max-w-sm text-xs leading-relaxed text-muted-foreground">
                  Replace this computer’s favorites and hidden models with the shared list.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!connected || resetting}
                  onClick={() => {
                    setResetting(true)
                    setError('')
                    void request('/api/agents/models/reset', {}, runtimeDefaultsSchema)
                      .then(refreshRuntimes)
                      .catch((error: unknown) =>
                        setError(error instanceof Error ? error.message : String(error)),
                      )
                      .finally(() => setResetting(false))
                  }}
                >
                  {resetting ? uiText('Switching…') : 'Use shared list here'}
                </Button>
              </div>
            )}
          </div>
        }
      />
      {!!fast.length && (
        <div className="grid gap-2 border-t border-border/50 px-5 py-3">
          <p className="text-xs text-muted-foreground">
            {fast.some(({ id }) => id === agent.model)
              ? uiText('The selected model supports Fast mode.')
              : uiText('These models support Fast mode.')}
          </p>
          <ul className="flex flex-wrap gap-1.5" aria-label={uiText('Models with Fast mode')}>
            {fast.map((model) => (
              <li key={model.id}>
                <Badge variant={model.id === agent.model ? 'default' : 'secondary'}>
                  <Zap aria-hidden className="size-3" />
                  {model.name}
                </Badge>
              </li>
            ))}
          </ul>
        </div>
      )}
      {!!error && (
        <p role="alert" className="px-5 py-2 text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
