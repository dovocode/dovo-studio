import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { RefreshCw, Rocket, Search, Star } from 'lucide-react'
import { Disclosure } from './disclosure'
import { Schema } from 'effect'
import { useApplicationState } from '@dovo/studio-core/state'
import { decode } from '@dovo/protocol'
import { ChoicePicker } from './choice-picker'
import { useEffect, type ReactNode } from 'react'
import {
  agentSchema,
  acpModelSetting,
  acpModeControl,
  changeModelSettings,
  modelPreferenceKey,
  modelCatalogChoices,
  modelDisplayName,
  type RuntimeDefaults,
  daybreakChoices,
  modelServiceTiers,
  modelReasoningLevels,
  selectedCatalogModel,
  serviceTierValue,
  type ModelCatalog,
  type Agent,
  type AgentDiscovery,
} from '@dovo/protocol'
import { Button } from './components/ui/button'
import { FormField } from './components/form-field'
import { Input } from './components/ui/input'
import { Switch } from './components/ui/switch'
export function ModelSettings({
  agent,
  onChange,
  loadModels,
  connected,
  modes = true,
  preferences = {},
  onPreference,
  preferenceScopeControls,
  layout,
}: {
  agent: Agent
  onChange: (agent: Agent) => void
  loadModels: (agent: AgentDiscovery) => Promise<ModelCatalog>
  connected: boolean
  preferences?: RuntimeDefaults['modelPreferences']
  onPreference?: (key: string, change: { favorite?: boolean; disabled?: boolean }) => Promise<void>
  preferenceScopeControls?: ReactNode
  modes?: boolean
  layout?: 'settings'
}) {
  const uiText = useInterfaceText()

  const [catalog, setCatalog] = useApplicationState<ModelCatalog | null>(null),
    [error, setError] = useApplicationState(''),
    [loading, setLoading] = useApplicationState(false),
    [refresh, setRefresh] = useApplicationState(0),
    [custom, setCustom] = useApplicationState(false),
    [modelQuery, setModelQuery] = useApplicationState('')
  const key = JSON.stringify({
    provider: agent.provider,
    endpoint: agent.endpoint,
    args: agent.args,
    env: agent.env,
    executablePath: agent.executablePath,
    configDirectory: agent.configDirectory,
    model: ['acp', 'grok'].includes(agent.provider) ? agent.model : '',
    acpInstallationId: agent.provider === 'acp' ? agent.acpInstallationId : undefined,
    acpMode: agent.provider === 'acp' ? agent.acpMode : undefined,
    acpConfig: agent.provider === 'acp' ? agent.acpConfig : undefined,
  })
  const canDiscover =
    connected &&
    (agent.provider !== 'acp' ||
      !!agent.acpInstallationId ||
      !!agent.endpoint.trim() ||
      refresh > 0)
  useEffect(() => {
    let stopped = false
    setCatalog(null)
    setError('')
    setLoading(canDiscover)
    if (!canDiscover) return
    const timer = setTimeout(() => {
      void loadModels(JSON.parse(key))
        .then((value) => {
          if (!stopped) setCatalog(value)
        })
        .catch((error) => {
          if (!stopped) setError(String(error))
        })
        .finally(() => {
          if (!stopped) setLoading(false)
        })
    }, 400)
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [key, canDiscover, loadModels, refresh])
  const preferenceKey = (model: string) =>
    modelPreferenceKey(agent.provider, model, agent.acpInstallationId)
  const allModels = modelCatalogChoices(catalog?.models ?? [])
  const models = allModels
      .filter(
        (model) => !preferences[preferenceKey(model.id)]?.disabled || model.id === agent.model,
      )
      .slice()
      .sort(
        (a, b) =>
          Number(preferences[preferenceKey(b.id)]?.favorite ?? false) -
          Number(preferences[preferenceKey(a.id)]?.favorite ?? false),
      ),
    selected = selectedCatalogModel(catalog, agent.model)
  const efforts = modelReasoningLevels(catalog, agent.model)
  const acpMode = acpModeControl(agent, catalog)
  const changeModel = (model: string) => onChange(changeModelSettings(agent, { model }, catalog))
  const discoveryStatus = loading
    ? 'Loading provider models…'
    : !connected
      ? 'Connect to discover models and reasoning levels.'
      : agent.provider === 'acp' && !agent.acpInstallationId && !agent.endpoint.trim()
        ? 'Install or select an ACP agent, or enter a custom command to discover its models.'
        : !efforts.length
          ? 'Select a model that advertises reasoning options.'
          : selected?.description
  const visibleCatalogModels = allModels.filter((model) => {
    const needle = modelQuery.trim().toLowerCase()
    return (
      !needle ||
      model.name.toLowerCase().includes(needle) ||
      model.id.toLowerCase().includes(needle)
    )
  })
  const sortedCatalogModels = visibleCatalogModels.slice().sort((a, b) => {
    const aFav = Number(preferences[preferenceKey(a.id)]?.favorite ?? false)
    const bFav = Number(preferences[preferenceKey(b.id)]?.favorite ?? false)
    if (aFav !== bFav) return bFav - aFav
    const aDisabled = Number(preferences[preferenceKey(a.id)]?.disabled ?? false)
    const bDisabled = Number(preferences[preferenceKey(b.id)]?.disabled ?? false)
    return aDisabled - bDisabled
  })
  return (
    <div className={layout === 'settings' ? 'divide-y divide-border/50' : 'grid gap-3'}>
      <div className={layout === 'settings' ? 'space-y-2.5 px-5 py-3' : 'grid gap-2'}>
        <FormField label={uiText('Model')} layout={layout}>
          <div className="flex min-w-0 items-center gap-1.5">
            <ChoicePicker
              aria-label={uiText('Model')}
              className="min-w-0 flex-1"
              value={custom ? '__custom__' : agent.model}
              onValueChange={(selection) => {
                const value = selection
                setCustom(value === '__custom__')
                if (value !== '__custom__') changeModel(value)
              }}
            >
              <option value="">Provider default</option>
              {agent.model && !selected && (
                <option value={agent.model}>{modelDisplayName(agent.model)} (saved/custom)</option>
              )}
              {models.map((model) => (
                <option key={model.id} value={model.id}>
                  {model.name}
                </option>
              ))}
              <option value="__custom__">Custom model…</option>
            </ChoicePicker>
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="shrink-0"
              aria-label="Refresh models"
              title="Refresh models"
              disabled={!connected || loading}
              onClick={() => setRefresh((value) => value + 1)}
            >
              <RefreshCw className={loading ? 'size-3.5 animate-spin' : 'size-3.5'} />
            </Button>
          </div>
        </FormField>
        {(custom || (!!agent.model && !selected)) && (
          <Input
            aria-label="Custom model ID"
            placeholder={agent.provider === 'opencode' ? 'provider/model' : 'Model ID'}
            value={agent.model}
            onChange={(event) => changeModel(event.target.value)}
          />
        )}
      </div>
      <div className={layout === 'settings' ? 'space-y-1.5 px-5 py-3' : 'grid gap-2'}>
        <FormField
          layout={layout}
          label={agent.provider === 'opencode' ? 'Reasoning / model variant' : 'Reasoning level'}
        >
          <ChoicePicker
            aria-label="Reasoning level"
            icons={{ ultra: <Rocket className="size-3.5" /> }}
            className="h-9 rounded-md border bg-background px-2 text-xs"
            value={agent.reasoning ?? ''}
            onValueChange={(selection) =>
              onChange(changeModelSettings(agent, { reasoning: selection }, catalog))
            }
          >
            <option value="">Provider default</option>
            {agent.reasoning && !efforts.some((e) => e.id === agent.reasoning) && (
              <option value={agent.reasoning}>{agent.reasoning} (saved)</option>
            )}
            {efforts.map((effort) => (
              <option key={effort.id} value={effort.id}>
                {effort.name}
              </option>
            ))}
          </ChoicePicker>
        </FormField>
        {discoveryStatus && <p className="text-xs text-muted-foreground">{discoveryStatus}</p>}
      </div>
      {modes && agent.provider === 'acp' && catalog?.acp && (
        <div className={layout === 'settings' ? 'px-5 py-3' : undefined}>
          <ProviderOptions collapsed={layout === 'settings'}>
            {!!catalog.acp.modes.length && (
              <FormField label="ACP mode" layout={layout}>
                <ChoicePicker
                  aria-label="ACP mode"
                  className="h-9 rounded-md border bg-background px-2 text-xs"
                  value={acpMode.value}
                  onValueChange={(mode) => onChange(acpMode.change(mode))}
                >
                  <option value="">Provider default</option>
                  {acpMode.value &&
                    !catalog.acp.modes.some((mode) => mode.id === acpMode.value) && (
                      <option value={acpMode.value}>{acpMode.value} (saved)</option>
                    )}
                  {catalog.acp.modes.map((mode) => (
                    <option key={mode.id} value={mode.id}>
                      {mode.name}
                    </option>
                  ))}
                </ChoicePicker>
              </FormField>
            )}
            {catalog.acp.configOptions
              .filter((option) => option.id !== acpMode.configId && !acpModelSetting(option))
              .map((option) => {
                const value = agent.acpConfig?.[option.id] ?? option.currentValue
                return (
                  <FormField key={option.id} label={option.name} layout={layout}>
                    {option.options.length ? (
                      <ChoicePicker
                        aria-label={`ACP ${option.name}`}
                        className="h-9 rounded-md border bg-background px-2 text-xs"
                        value={value}
                        onValueChange={(next) =>
                          onChange({
                            ...agent,
                            acpConfig: { ...agent.acpConfig, [option.id]: next },
                          })
                        }
                      >
                        {value && !option.options.some((item) => item.id === value) && (
                          <option value={value}>{value} (saved)</option>
                        )}
                        {option.options.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.name}
                          </option>
                        ))}
                      </ChoicePicker>
                    ) : (
                      <Input
                        aria-label={`ACP ${option.name}`}
                        value={value}
                        onChange={(event) =>
                          onChange({
                            ...agent,
                            acpConfig: { ...agent.acpConfig, [option.id]: event.target.value },
                          })
                        }
                      />
                    )}
                  </FormField>
                )
              })}
            {!!catalog.acp.commands.length && (
              <Disclosure title={<> Supported commands </>}>
                <ul className="mt-2 grid gap-1">
                  {catalog.acp.commands.map((command) => (
                    <li key={command.name}>
                      <span className="font-medium text-foreground">{command.name}</span>
                      {command.inputHint ? ` · ${command.inputHint}` : ''}
                      {command.description ? ` — ${command.description}` : ''}
                    </li>
                  ))}
                </ul>
              </Disclosure>
            )}
          </ProviderOptions>
        </div>
      )}
      {modes && agent.provider === 'codex' && (
        <div className={layout === 'settings' ? 'px-5 py-3' : undefined}>
          <ProviderOptions collapsed={layout === 'settings'}>
            <FormField label="Speed" layout={layout}>
              <ChoicePicker
                aria-label="Service tier"
                value={serviceTierValue(agent.serviceTier)}
                onValueChange={(serviceTier) =>
                  onChange({
                    ...agent,
                    serviceTier,
                  })
                }
              >
                {modelServiceTiers(catalog, agent.model, agent.serviceTier).map((tier) => (
                  <option key={tier.id} value={tier.id} disabled={tier.disabled}>
                    {tier.name}
                  </option>
                ))}
              </ChoicePicker>
            </FormField>
            <p className="text-xs text-muted-foreground">
              {catalog?.codex?.fastModeBlocked
                ? 'Fast mode is disabled by the runtime’s managed policy.'
                : modelServiceTiers(catalog, agent.model, agent.serviceTier).find(
                    (tier) => tier.id === serviceTierValue(agent.serviceTier),
                  )?.description}
            </p>
            <FormField label="Daybreak" layout={layout}>
              <ChoicePicker
                aria-label="Daybreak mode"
                value={agent.cyberAccessProgram ?? ''}
                onValueChange={(program) =>
                  onChange({
                    ...agent,
                    cyberAccessProgram: program
                      ? decode(
                          Schema.required(agentSchema.fields.cyberAccessProgram.schema.schema),
                          program,
                        )
                      : undefined,
                  })
                }
              >
                {daybreakChoices(catalog, agent.cyberAccessProgram).map((choice) => (
                  <option
                    key={choice.id}
                    value={choice.id}
                    disabled={
                      choice.id !== '' &&
                      choice.id !== 'standard' &&
                      !catalog?.codex?.daybreakPrograms.some((program) => program === choice.id)
                    }
                  >
                    {choice.name}
                  </option>
                ))}
              </ChoicePicker>
            </FormField>
            <p className="text-xs text-muted-foreground">
              {catalog?.codex?.daybreakPrograms.length
                ? 'Authorized cybersecurity mode for each turn. Codex checks account and model access. Auto review is recommended; your access setting stays unchanged.'
                : 'Daybreak requires an eligible ChatGPT account and an updated Codex harness. Available programs appear after model discovery.'}
            </p>
          </ProviderOptions>
        </div>
      )}
      {onPreference && (
        <div className={layout === 'settings' ? 'px-5 py-3' : undefined}>
          <Disclosure title={<> Model visibility & favorites ({allModels.length}) </>}>
            <div className="mt-3 grid gap-3">
              {preferenceScopeControls}
              {allModels.length > 6 && (
                <div className="relative">
                  <Search
                    aria-hidden="true"
                    className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                  />
                  <Input
                    aria-label="Filter models"
                    className="h-8 pl-8 text-xs"
                    placeholder="Filter models…"
                    value={modelQuery}
                    onChange={(event) => setModelQuery(event.target.value)}
                  />
                </div>
              )}
              <div className="max-h-64 divide-y divide-border/50 overflow-y-auto rounded-lg border border-border/60 bg-background/40">
                {sortedCatalogModels.length > 0 ? (
                  sortedCatalogModels.map((model) => {
                    const key = preferenceKey(model.id)
                    const preference = preferences[key]
                    const enabled = !preference?.disabled
                    const save = (change: { favorite?: boolean; disabled?: boolean }) =>
                      void onPreference(key, change).catch((error: unknown) =>
                        setError(error instanceof Error ? error.message : String(error)),
                      )
                    return (
                      <div
                        key={model.id}
                        className={`flex items-center gap-2.5 px-3 py-2 text-xs transition-colors ${enabled ? '' : 'opacity-60'}`}
                      >
                        <div className="min-w-0 flex-1">
                          <span className="block truncate font-medium text-foreground">
                            {model.name}
                          </span>
                          {model.name !== model.id && (
                            <span className="block truncate font-mono text-[11px] text-muted-foreground">
                              {model.id}
                            </span>
                          )}
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className={`size-7 shrink-0 p-0 ${preference?.favorite ? 'text-amber-500 hover:text-amber-400' : 'text-muted-foreground hover:text-foreground'}`}
                          aria-label={`Favorite ${model.name}`}
                          title={preference?.favorite ? 'Remove favorite' : 'Favorite model'}
                          aria-pressed={!!preference?.favorite}
                          onClick={() => save({ favorite: !preference?.favorite })}
                        >
                          <Star
                            className="size-3.5"
                            fill={preference?.favorite ? 'currentColor' : 'none'}
                          />
                        </Button>
                        <Switch
                          aria-label={`Show ${model.name}`}
                          checked={enabled}
                          onCheckedChange={(checked) => save({ disabled: !checked })}
                        />
                      </div>
                    )
                  })
                ) : (
                  <p className="px-3 py-4 text-center text-xs text-muted-foreground">
                    {loading
                      ? 'Loading provider models…'
                      : allModels.length
                        ? `No models match “${modelQuery}”.`
                        : 'No models reported by this provider yet.'}
                  </p>
                )}
              </div>
            </div>
          </Disclosure>
        </div>
      )}
      {error && (
        <p
          role="alert"
          className={
            layout === 'settings'
              ? 'px-5 py-2.5 text-xs text-destructive'
              : 'text-xs text-destructive'
          }
        >
          {error} Custom model entry is still available.
        </p>
      )}
    </div>
  )
}

function ProviderOptions({ collapsed, children }: { collapsed: boolean; children: ReactNode }) {
  if (!collapsed) return <>{children}</>
  return (
    <Disclosure title={<> Advanced provider options </>}>
      <div className="mt-3 grid gap-3">{children}</div>
    </Disclosure>
  )
}
