import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useConfirmation } from '@dovo/studio-core'
import { Disclosure } from '@dovo/studio-ui'
import { settingsChanges, supportsUtilities } from '@dovo/protocol'
import { configuredTaskHarness } from '@dovo/protocol'
import { useApplicationState } from '@dovo/studio-core/state'
import {
  acpHarnessChoiceId,
  acpHarnessName,
  acpInstallationHarness,
  decode,
  isAntigravityAcp,
  resolveTitleHarness,
  titleSettingsForHarness,
} from '@dovo/protocol'
import { AcpRegistry } from './acp-registry'
import { useCallback, useEffect, useRef } from 'react'
import {
  titleGenerationSettingsSchema,
  modelCatalogSchema,
  useSettingsDraft,
  providers,
  providerSchema,
  type TitleGenerationSettings as Settings,
  type AgentDiscovery,
} from '@dovo/studio-core'
import { useSelectedWorkspace } from './workspace-selector'
import {
  SecretReferenceFields,
  SettingsSaveBar,
  Button,
  Checkbox,
  ChoicePicker,
  FormField,
  ModelSettings,
  Input,
  Textarea,
} from '@dovo/studio-ui'
export function TitleSettings({ selection = false }: { selection?: boolean }) {
  const uiText = useInterfaceText()

  const settingsPath = selection ? '/api/agents/selection-settings' : '/api/agents/title-settings'
  const {
    agents,
    request,
    connected,
    acpInstallations,
    defaults,
    smartModelSelectionEnabled,
    autoProjectSelectionEnabled,
    textGeneratorsSupported,
    titleCustomInstructionsSupported,
    extendedExternalSecretsSupported,
  } = useSelectedWorkspace((store) => ({
    agents: store.workspace.agents,
    request: store.request,
    connected: store.connected,
    acpInstallations: store.snapshot?.acpInstallations,
    defaults: store.snapshot?.defaults,
    smartModelSelectionEnabled: store.snapshot?.smartModelSelectionEnabled === true,
    autoProjectSelectionEnabled: store.snapshot?.autoProjectSelectionEnabled === true,
    textGeneratorsSupported: !!store.snapshot?.textGeneratorsSupported,
    titleCustomInstructionsSupported: !!store.snapshot?.titleCustomInstructionsSupported,
    extendedExternalSecretsSupported: !!store.snapshot?.extendedExternalSecretsSupported,
  }))
  const installations = acpInstallations ?? []
  const [settings, setSettings] = useApplicationState<Settings | null>(null)
  const [baseline, setBaseline] = useApplicationState<Settings | null>(null)
  const [error, setError] = useApplicationState('')
  const [loadError, setLoadError] = useApplicationState('')
  const [reload, setReload] = useApplicationState(0)
  const [busy, setBusy] = useApplicationState(false)
  const [saved, setSaved] = useApplicationState(false)
  const form = useRef<HTMLFormElement>(null)
  const protectDraft = useRef(false)
  useEffect(() => {
    if (protectDraft.current) return
    let stopped = false
    if (!connected) return
    setSettings(null)
    setBaseline(null)
    setError('')
    setSaved(false)
    setLoadError('')
    void request(`${settingsPath}/read`, {}, titleGenerationSettingsSchema)
      .then((value) => {
        if (!stopped) {
          setSettings(value)
          setBaseline(value)
        }
      })
      .catch((e: unknown) => {
        if (!stopped) setLoadError(message(e))
      })
    return () => {
      stopped = true
    }
  }, [connected, request, reload, settingsPath])
  const loadModels = useCallback(
    (agent: AgentDiscovery) => request('/api/agents/models', agent, modelCatalogSchema),
    [request],
  )
  const harness = settings
    ? resolveTitleHarness(settings, agents, configuredTaskHarness(defaults))
    : undefined
  const unsupported = providerSchema.literals
    .filter((provider) => !supportsUtilities(provider))
    .map((provider) => providers[provider].short)
  const dirty = !!settings && JSON.stringify(settings) !== JSON.stringify(baseline)
  protectDraft.current = dirty
  useSettingsDraft(dirty, busy)
  const confirm = useConfirmation(JSON.stringify([settingsPath, settings, busy]))
  const reloadSettings = async () => {
    if (
      dirty &&
      !(await confirm({
        title: 'Reload saved settings?',
        description:
          'Your unsaved edits will be discarded and replaced with the latest saved settings.',
        confirmLabel: 'Discard and reload',
        destructive: true,
      }))
    )
      return
    setBaseline(settings)
    setReload((value) => value + 1)
  }
  const edit = (next: Settings) => {
    setSettings(next)
    setSaved(false)
  }
  if (selection && !smartModelSelectionEnabled && !autoProjectSelectionEnabled) return null
  return (
    <section className="studio-agent-editor overflow-clip rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3">
      <header className="border-b border-border/50 px-5 py-3.5">
        <h2 className="text-sm font-semibold">
          {selection
            ? 'Model for Scope, Tune & Maestro selection (experimental)'
            : 'Model for titles & dictation'}
        </h2>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          {selection
            ? 'Choose the utility model that selects projects, harnesses and coding models. By default it inherits the explicit title model.'
            : uiText(
                'Choose a coding harness or direct API model for titles, commit and PR text, and dictation cleanup.',
              )}
        </p>
      </header>
      <div>
        {!connected ? (
          <p role="status" className="px-5 py-4 text-xs text-muted-foreground">
            Connect to this computer to change titles and dictation.
          </p>
        ) : loadError ? (
          <div
            role="alert"
            className="flex flex-wrap items-center gap-3 px-5 py-4 text-xs text-destructive"
          >
            <span>Title settings could not be loaded. {loadError}</span>
            <Button size="sm" variant="outline" onClick={reloadSettings}>
              {uiText('Try again')}
            </Button>
          </div>
        ) : !settings ? (
          <p role="status" className="px-5 py-4 text-xs text-muted-foreground">
            {uiText('Loading title settings…')}
          </p>
        ) : (
          <form
            ref={form}
            onSubmit={(e) => {
              e.preventDefault()
              if (!baseline) return
              setBusy(true)
              setError('')
              setSaved(false)
              void request(
                `${settingsPath}/save`,
                { before: baseline, after: settings },
                titleGenerationSettingsSchema,
              )
                .then((value) => {
                  setSettings(value)
                  setBaseline(value)
                  setSaved(true)
                })
                .catch((e: unknown) => setError(message(e)))
                .finally(() => setBusy(false))
            }}
          >
            <fieldset disabled={busy || !connected} className="min-w-0 divide-y divide-border/50">
              {textGeneratorsSupported && !(selection && settings.inheritTitleModel) && (
                <section aria-label="Utility text target" className="divide-y divide-border/50">
                  <div className="bg-muted/20 px-5 py-2">
                    <h3 className="text-xs font-medium text-muted-foreground">
                      Utility text target
                    </h3>
                  </div>
                  <div className="px-5 py-3">
                    <FormField layout="settings" label={uiText('Generate text with')}>
                      <ChoicePicker
                        aria-label={uiText('Generate text with')}
                        value={settings.generator?.kind ?? 'harness'}
                        onValueChange={(kind) => {
                          if (kind === 'harness') edit({ ...settings, generator: undefined })
                          else if (kind === 'openai' || kind === 'anthropic')
                            edit({
                              ...settings,
                              generator: {
                                kind,
                                model: '',
                                baseUrl:
                                  kind === 'openai'
                                    ? 'https://api.openai.com/v1'
                                    : 'https://api.anthropic.com/v1',
                                apiKey: {
                                  provider: 'environment',
                                  reference:
                                    kind === 'openai' ? 'OPENAI_API_KEY' : 'ANTHROPIC_API_KEY',
                                },
                              },
                            })
                        }}
                      >
                        <option value="harness">{uiText('Coding harness')}</option>
                        <option value="openai">{uiText('OpenAI-compatible API')}</option>
                        <option value="anthropic">{uiText('Anthropic API')}</option>
                      </ChoicePicker>
                    </FormField>
                  </div>
                  {settings.generator && (
                    <>
                      <div className="px-5 py-3">
                        <FormField layout="settings" label={uiText('API base URL')}>
                          <Input
                            type="url"
                            required
                            value={settings.generator.baseUrl}
                            onChange={(event) =>
                              edit({
                                ...settings,
                                generator: { ...settings.generator!, baseUrl: event.target.value },
                              })
                            }
                          />
                        </FormField>
                      </div>
                      <div className="px-5 py-3">
                        <FormField layout="settings" label={uiText('API model ID')}>
                          <Input
                            required
                            value={settings.generator.model}
                            onChange={(event) =>
                              edit({
                                ...settings,
                                generator: { ...settings.generator!, model: event.target.value },
                              })
                            }
                          />
                        </FormField>
                      </div>
                      <div className="space-y-3 px-5 py-3">
                        <label className="flex items-center gap-2 text-xs">
                          <Checkbox
                            checked={!!settings.generator.apiKey}
                            onCheckedChange={(checked) =>
                              edit({
                                ...settings,
                                generator: {
                                  ...settings.generator!,
                                  apiKey:
                                    checked === true
                                      ? { provider: 'environment', reference: 'OPENAI_API_KEY' }
                                      : undefined,
                                },
                              })
                            }
                          />
                          API key required
                        </label>
                        {settings.generator.apiKey && (
                          <SecretReferenceFields
                            value={settings.generator.apiKey}
                            extendedSecretsSupported={extendedExternalSecretsSupported}
                            onChange={(apiKey) =>
                              edit({ ...settings, generator: { ...settings.generator!, apiKey } })
                            }
                          />
                        )}
                        <p className="text-xs leading-relaxed text-muted-foreground">
                          Sends utility text to this API. No tools or checkout access. The harness
                          below remains the fallback for work that needs files.
                        </p>
                      </div>
                    </>
                  )}
                </section>
              )}

              <section className="divide-y divide-border/50">
                <div className="bg-muted/20 px-5 py-2">
                  <h3 className="text-xs font-medium text-muted-foreground">Harness &amp; model</h3>
                </div>
                <div className="px-5 py-3">
                  <FormField layout="settings" label={uiText('Provider')}>
                    <ChoicePicker
                      aria-label={
                        selection
                          ? uiText('Scope, Tune & Maestro selector harness')
                          : 'Titles & dictation provider'
                      }
                      value={
                        selection && settings.inheritTitleModel
                          ? 'title'
                          : settings.harness
                            ? settings.harness.provider === 'acp' &&
                              settings.harness.acpInstallationId
                              ? acpHarnessChoiceId(settings.harness.acpInstallationId)
                              : `harness:${settings.harness.provider}`
                            : settings.agentId
                      }
                      onValueChange={(agentId) => {
                        if (agentId === 'title') {
                          edit({ ...settings, inheritTitleModel: true })
                          return
                        }
                        const installation = installations.find(
                          (item) => acpHarnessChoiceId(item.id) === agentId,
                        )
                        edit({
                          ...settings,
                          inheritTitleModel: selection ? false : undefined,
                          agentId: installation || agentId.startsWith('harness:') ? '' : agentId,
                          harness: installation
                            ? acpInstallationHarness(installation)
                            : agentId.startsWith('harness:')
                              ? {
                                  provider: decode(providerSchema, agentId.slice(8)),
                                  endpoint: '',
                                }
                              : undefined,
                          model: '',
                          reasoning: '',
                        })
                      }}
                    >
                      <option value="" disabled>
                        {uiText('Choose a harness')}
                      </option>
                      {selection && <option value="title">{uiText('Inherit title model')}</option>}
                      {providerSchema.literals.filter(supportsUtilities).map((provider) => (
                        <option key={provider} value={`harness:${provider}`}>
                          {providers[provider].short}
                        </option>
                      ))}
                      {installations.map((installation) => (
                        <option key={installation.id} value={acpHarnessChoiceId(installation.id)}>
                          {isAntigravityAcp(installation.id, '', [])
                            ? 'Antigravity'
                            : `${installation.name} · ACP agent`}
                        </option>
                      ))}
                      {agents
                        .filter((a) => supportsUtilities(a.provider))
                        .map((a) => {
                          const label =
                            acpHarnessName(a, installations) ?? providers[a.provider].short
                          return (
                            <option key={a.id} value={a.id}>
                              {a.name === label ? a.name : `${a.name} · ${label} profile`}
                            </option>
                          )
                        })}
                    </ChoicePicker>
                    <p className="font-normal leading-relaxed">
                      Choose a provider, an installed ACP agent or one of your agent profiles.{' '}
                      {unsupported.length > 0 &&
                        `${unsupported.join(', ')} cannot generate titles.`}
                    </p>
                  </FormField>
                </div>
                {settings.harness && !(selection && settings.inheritTitleModel) && (
                  <div className="px-5 py-3">
                    <Disclosure title={<> Connection (optional) </>}>
                      <div className="mt-3 grid gap-3">
                        <FormField layout="settings" label="Executable or server URL">
                          <Input
                            value={settings.harness.endpoint}
                            onChange={(e) => {
                              if (settings.harness)
                                edit({
                                  ...settings,
                                  harness: {
                                    ...settings.harness,
                                    endpoint: e.target.value,
                                  },
                                })
                            }}
                            placeholder="Use this computer’s default"
                          />
                        </FormField>
                        {settings.harness.provider === 'acp' && (
                          <FormField layout="settings" label={uiText('Arguments (one per line)')}>
                            <Textarea
                              value={(settings.harness.args ?? []).join('\n')}
                              onChange={(e) => {
                                if (settings.harness)
                                  edit({
                                    ...settings,
                                    harness: {
                                      ...settings.harness,
                                      args: e.target.value.split('\n').filter(Boolean),
                                    },
                                  })
                              }}
                            />
                          </FormField>
                        )}
                      </div>
                    </Disclosure>
                  </div>
                )}
                {harness?.provider === 'acp' && (
                  <div className="px-5 py-3">
                    <AcpRegistry
                      agent={{ ...harness, model: settings.model, reasoning: settings.reasoning }}
                      onChange={(agent) => edit({ ...settings, ...titleSettingsForHarness(agent) })}
                    />
                  </div>
                )}
                {selection && settings.inheritTitleModel ? (
                  <p className="px-5 py-3 text-xs text-muted-foreground">
                    Uses the title harness and model. Choose a harness above to override it.
                  </p>
                ) : harness ? (
                  <ModelSettings
                    layout="settings"
                    preferences={defaults?.modelPreferences}
                    modes={false}
                    agent={{
                      ...harness,
                      model: settings.model,
                      reasoning: settings.reasoning,
                    }}
                    onChange={(agent) =>
                      edit({
                        ...settings,
                        model: agent.model,
                        reasoning: agent.reasoning ?? '',
                      })
                    }
                    loadModels={loadModels}
                    connected={connected}
                  />
                ) : (
                  <p role="alert" className="px-5 py-3 text-xs text-destructive">
                    The selected profile is no longer available. Choose another provider.
                  </p>
                )}
              </section>
              <section
                aria-label={uiText('Custom instructions')}
                className="divide-y divide-border/50"
              >
                <div className="bg-muted/20 px-5 py-2">
                  <h3 className="text-xs font-medium text-muted-foreground">
                    {uiText('Custom instructions')}
                  </h3>
                </div>
                {selection ? (
                  <div className="grid gap-4 px-5 py-3">
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {uiText(
                        'Added to the built-in selection instructions for each mode. Leave blank to use defaults.',
                      )}
                    </p>
                    {(
                      [
                        [
                          'scopePrompt',
                          'Scope',
                          'Example: Prefer the implementation owner repo and keep shared schema links read-only unless edits are needed.',
                        ],
                        [
                          'tunePrompt',
                          'Tune',
                          'Example: Use lightweight models for typos and docs; reserve high reasoning for concurrency or migrations.',
                        ],
                        [
                          'maestroPrompt',
                          'Maestro',
                          'Example: Prefer Claude for UI and architecture, Codex for backend tests, and local Qwen for quick edits.',
                        ],
                      ] as const
                    ).map(([key, label, placeholder]) => (
                      <FormField key={key} layout="settings" label={`${label} custom instructions`}>
                        <div className="grid gap-1.5">
                          <Textarea
                            aria-label={`${label} custom instructions`}
                            rows={3}
                            maxLength={12000}
                            placeholder={placeholder}
                            value={settings[key] ?? ''}
                            onChange={(event) =>
                              edit({ ...settings, [key]: event.target.value || undefined })
                            }
                          />
                          {settings[key] && (
                            <div className="flex justify-end">
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={() => edit({ ...settings, [key]: undefined })}
                              >
                                Clear {label} instructions
                              </Button>
                            </div>
                          )}
                        </div>
                      </FormField>
                    ))}
                  </div>
                ) : titleCustomInstructionsSupported ? (
                  <div className="grid gap-3 px-5 py-3">
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {uiText(
                        'Added to the built-in title generation instructions. Leave blank to use defaults.',
                      )}
                    </p>
                    <FormField layout="settings" label={uiText('Title custom instructions')}>
                      <div className="grid gap-1.5">
                        <Textarea
                          aria-label={uiText('Title custom instructions')}
                          rows={3}
                          maxLength={12000}
                          placeholder="Example: Keep titles under 6 words, use sentence case, and avoid em-dashes."
                          value={settings.titlePrompt ?? ''}
                          onChange={(event) =>
                            edit({ ...settings, titlePrompt: event.target.value || undefined })
                          }
                        />
                        {settings.titlePrompt && (
                          <div className="flex justify-end">
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() => edit({ ...settings, titlePrompt: undefined })}
                            >
                              {uiText('Clear Title instructions')}
                            </Button>
                          </div>
                        )}
                      </div>
                    </FormField>
                  </div>
                ) : (
                  <p className="px-5 py-3 text-xs leading-relaxed text-muted-foreground">
                    Update this computer&apos;s runtime to add custom instructions for title
                    generation.
                  </p>
                )}
              </section>
              <div className="px-5 py-3">
                <SettingsSaveBar
                  surface="embedded"
                  saveLabel={selection ? 'Save selection model' : 'Save title settings'}
                  dirty={dirty}
                  saving={busy}
                  saved={saved}
                  changes={settingsChanges(baseline ?? {}, settings)}
                  saveError={error}
                  readLatestChanges={async () =>
                    settingsChanges(
                      baseline ?? {},
                      await request(`${settingsPath}/read`, {}, titleGenerationSettingsSchema),
                    )
                  }
                  description={`Changes apply to new threads on this computer.`}
                  disabled={
                    !connected ||
                    (!settings.generator &&
                      !(selection && settings.inheritTitleModel) &&
                      (!harness ||
                        !settings.model.trim() ||
                        (!settings.harness && !settings.agentId)))
                  }
                  onDiscard={() => {
                    setSettings(baseline)
                    setError('')
                  }}
                  onSave={() => form.current?.requestSubmit()}
                />
              </div>
            </fieldset>
          </form>
        )}
        {error && (
          <div
            role="alert"
            className="flex flex-wrap items-center gap-3 border-t border-border/50 px-5 py-3 text-xs text-destructive"
          >
            <span>{error}</span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy || !connected}
              onClick={reloadSettings}
            >
              {uiText('Reload settings')}
            </Button>
          </div>
        )}
      </div>
    </section>
  )
}
const message = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause))
