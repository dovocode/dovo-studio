import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useAppPreferences, updateAppPreferences, useConfirmation } from '@dovo/studio-core'
import { Disclosure } from '@dovo/studio-ui'
import { useEffect } from 'react'
import { Copy, Star, Plus, Search, RotateCcw, Trash2 } from 'lucide-react'
import { useApplicationState } from '@dovo/studio-core/state'
import {
  acpHarnessName,
  randomUUID,
  defaultTaskHarness,
  responses,
  scopedSettingsResultSchema,
  settingsScopeLabels,
  scopedAgentEntries,
  modelDisplayName,
  providerDisplayName,
  runtimeComputerName,
  runtimeDefaultsSchema,
  builtInAgentDefinition,
  type Agent,
  type Repository,
  type SettingsScope,
} from '@dovo/protocol'
import { useWorkspace, providers } from '@dovo/studio-core'
import { AgentAvatar, Button, ChoicePicker, Input, SettingSource } from '@dovo/studio-ui'
import { AgentEditor } from './agent-editor'
import { ProviderCheck } from './provider-check'
export function ScopedAgents({
  scope,
  repository,
  onOpenRuntime,
}: {
  scope: SettingsScope
  repository?: Repository
  onOpenRuntime: () => void
}) {
  const uiText = useInterfaceText()

  const { snapshot, workspace, request, connected, refreshRuntimes, runtimes, activeRuntimeId } =
    useWorkspace()
  const { globalModelPreferences, globalModelPreferencesUpdatedAt } = useAppPreferences()
  const [settings, setSettings] = useApplicationState<
    typeof scopedSettingsResultSchema.Type | null
  >(null)
  const [error, setError] = useApplicationState('')
  const [busy, setBusy] = useApplicationState(false)
  const [editing, setEditing] = useApplicationState<Agent | null>(null)
  const [selectedId, setSelectedId] = useApplicationState('')
  const [dirty, setDirty] = useApplicationState(false)
  const [notice, setNotice] = useApplicationState('')
  const [query, setQuery] = useApplicationState('')
  const [retry, setRetry] = useApplicationState(0)
  const confirm = useConfirmation(
    JSON.stringify([scope, repository?.id, settings, selectedId, dirty, editing, busy]),
  )
  useEffect(() => {
    if (!connected || !snapshot?.scopedAgentsSupported) return
    let current = true
    void request(
      '/api/agents/settings/read',
      { scope, repositoryId: repository?.id, includeAgents: true },
      scopedSettingsResultSchema,
    )
      .then((value) => {
        if (current) {
          setSettings(value)
          setError('')
        }
      })
      .catch((error: unknown) => {
        if (current) setError(message(error))
      })
    return () => {
      current = false
    }
  }, [request, connected, scope, repository?.id, snapshot?.scopedAgentsSupported, retry])
  const save = async (agents: Agent[]) => {
    if (!settings) throw new Error('Reload settings before saving')
    setBusy(true)
    setError('')
    try {
      const value = await request(
        '/api/agents/settings/save',
        {
          scope,
          repositoryId: repository?.id,
          projectKey: settings.projectKey,
          includeAgents: true,
          before: settings.value,
          after: { ...settings.value, agents },
        },
        scopedSettingsResultSchema,
      )
      setSettings(value)
      void refreshRuntimes().catch(() => undefined)
    } finally {
      setBusy(false)
    }
  }
  const own = settings?.value.agents ?? []
  const origins = scopedAgentEntries(snapshot?.defaults, repository, workspace.agents, scope)
  const inherited = settings?.inherited.agents ?? []
  const agents = [...new Map([...inherited, ...own].map((agent) => [agent.id, agent])).values()]
  if (!snapshot?.scopedAgentsSupported)
    return (
      <div
        role="status"
        className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/30 px-4 py-3 text-xs text-muted-foreground"
      >
        <p>
          Update Dovo on{' '}
          {runtimeComputerName(
            runtimes.find((entry) => entry.profile.id === activeRuntimeId) ?? { snapshot },
          )}{' '}
          to manage agent profiles at every settings level.
        </p>
        <Button variant="outline" size="sm" onClick={onOpenRuntime}>
          Open Devices & runtime
        </Button>
      </div>
    )
  const selected = agents.find((agent) => agent.id === selectedId) ?? agents[0]
  const local = selected && own.some((entry) => entry.id === selected.id)
  const inheritedSelected = selected && inherited.some((entry) => entry.id === selected.id)
  const filtered = agents.filter((agent) =>
    `${agent.name} ${agent.provider} ${agent.model}`
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  )
  const origin = origins.find((entry) => entry.agent.id === selected?.id)?.scope ?? 'built-in'
  const sharedScope = scope === 'global' || scope === 'project'
  const globalPreferences =
    (snapshot?.defaults?.globalModelPreferencesUpdatedAt ?? 0) > globalModelPreferencesUpdatedAt
      ? (snapshot?.defaults?.globalModelPreferences ?? {})
      : (globalModelPreferences ?? snapshot?.defaults?.globalModelPreferences ?? {})
  const isAgentFavorite = (id: string) =>
    scope === 'global'
      ? !!(
          globalPreferences[`agent:${id}`]?.favorite ??
          snapshot?.defaults?.modelPreferences?.[`agent:${id}`]?.favorite
        )
      : !!snapshot?.defaults?.modelPreferences?.[`agent:${id}`]?.favorite
  const openAddProfile = () =>
    setEditing({
      ...defaultTaskHarness('codex'),
      permission: 'ask',
      id: randomUUID(),
      name: '',
    })
  const selectProfile = async (id: string) => {
    if (id === selected?.id) return
    if (
      dirty &&
      !(await confirm({
        title: 'Discard profile changes?',
        description: 'Your unsaved agent configuration changes will be lost.',
        confirmLabel: 'Discard changes',
        destructive: true,
      }))
    )
      return
    setNotice('')
    setSelectedId(id)
  }
  const toggleFavorite = (agent: Agent) => {
    const key = `agent:${agent.id}`
    const nextFavorite = !isAgentFavorite(agent.id)
    setBusy(true)
    const run = async () => {
      if (scope === 'global') {
        const nextPreferences = {
          ...globalPreferences,
          [key]: {
            favorite: nextFavorite,
            disabled: globalPreferences[key]?.disabled ?? false,
          },
        }
        const nextUpdatedAt = Math.max(
          Date.now(),
          globalModelPreferencesUpdatedAt + 1,
          (snapshot?.defaults?.globalModelPreferencesUpdatedAt ?? 0) + 1,
        )
        updateAppPreferences({
          globalModelPreferences: nextPreferences,
          globalModelPreferencesUpdatedAt: nextUpdatedAt,
        })
        await request(
          '/api/agents/presets/apply',
          {
            presets: [],
            modelPreferences: nextPreferences,
            modelPreferencesUpdatedAt: nextUpdatedAt,
          },
          responses.ok,
        )
        if (snapshot?.defaults?.modelPreferenceOverrides?.[key])
          await request(
            '/api/agents/models/preference',
            { key, inherit: true },
            runtimeDefaultsSchema,
          )
      } else {
        await request(
          '/api/agents/models/preference',
          { key, favorite: nextFavorite },
          runtimeDefaultsSchema,
        )
      }
      await refreshRuntimes()
    }
    void run()
      .catch((error: unknown) => setError(message(error)))
      .finally(() => setBusy(false))
  }
  return (
    <section className="studio-agents-profiles space-y-3">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold">{uiText('Agent profiles')}</h2>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            Customize a provider profile or add your own.
          </p>
        </div>
        <Button
          size="sm"
          variant="outline"
          disabled={!connected || !settings || busy}
          onClick={openAddProfile}
        >
          <Plus size={14} /> Add profile
        </Button>
      </div>
      <div className="studio-agents-picker">
        <ChoicePicker
          aria-label="Agent profile"
          value={selected?.id ?? ''}
          disabled={busy || !agents.length}
          onValueChange={(id) => void selectProfile(id)}
        >
          {agents.map((agent) => {
            const label = acpHarnessName(agent) ?? providerDisplayName(agent.provider)
            return (
              <option key={agent.id} value={agent.id}>
                {[
                  agent.name,
                  agent.name === label ? '' : label,
                  agent.model,
                  own.some((entry) => entry.id === agent.id) ? 'Set here' : 'Inherited',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </option>
            )
          })}
        </ChoicePicker>
      </div>
      <div className="studio-agents-layout">
        <nav aria-label="Provider configurations" className="studio-agents-navigation min-w-0">
          <div className="shrink-0 border-b border-border/50 px-3 py-2.5">
            <div className="relative">
              <Search
                aria-hidden="true"
                className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                aria-label="Search agent profiles"
                className="h-8 pl-8 text-xs"
                placeholder="Find an agent…"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </div>
          </div>
          <div className="studio-agents-navigation-list divide-y divide-border/50">
            {filtered.map((agent) => {
              const isCustomizedHere = own.some((entry) => entry.id === agent.id)
              const entryOrigin = origins.find((entry) => entry.agent.id === agent.id)?.scope
              const harnessLabel = acpHarnessName(agent) ?? providerDisplayName(agent.provider)
              const provider =
                acpHarnessName(agent) ??
                providers[agent.provider].short ??
                providers[agent.provider].name
              const model = modelDisplayName(agent.model)
              const context = [
                agent.name === harnessLabel ? '' : provider,
                model,
                isCustomizedHere
                  ? 'Customized here'
                  : entryOrigin === 'built-in'
                    ? 'Built-in'
                    : `From ${entryOrigin ? settingsScopeLabels[entryOrigin] : 'an earlier level'}`,
              ]
                .filter(Boolean)
                .join(' · ')
              const isSelected = selected?.id === agent.id
              const favorite = isAgentFavorite(agent.id)
              return (
                <button
                  key={agent.id}
                  type="button"
                  aria-pressed={isSelected}
                  disabled={busy}
                  onClick={() => void selectProfile(agent.id)}
                  className={`flex min-h-14 w-full items-center gap-2.5 rounded-none px-3.5 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${
                    isSelected ? 'studio-nav-selected rounded-none!' : 'hover:bg-muted/35'
                  }`}
                >
                  <AgentAvatar
                    provider={agent.provider}
                    harness={agent}
                    customIcon={agent.icon}
                    className="size-5 shrink-0"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <span className="truncate text-control font-medium text-foreground">
                        {agent.name}
                      </span>
                      {favorite && (
                        <Star
                          aria-hidden="true"
                          className="size-3 shrink-0 text-status-warning"
                          fill="currentColor"
                        />
                      )}
                      {isCustomizedHere && (
                        <span
                          aria-hidden="true"
                          title={`Customized at ${settingsScopeLabels[scope]}`}
                          className="ml-auto size-1.5 shrink-0 rounded-full bg-primary"
                        />
                      )}
                    </span>
                    <span
                      className="mt-0.5 block truncate text-xs text-muted-foreground"
                      title={context}
                    >
                      {context}
                    </span>
                  </span>
                </button>
              )
            })}
            {!agents.length && (
              <p role="status" className="p-4 text-xs text-muted-foreground">
                {!connected
                  ? 'Profiles unavailable offline.'
                  : settings
                    ? 'No agent profiles yet.'
                    : error
                      ? 'Profiles unavailable.'
                      : 'Loading profiles…'}
              </p>
            )}
            {agents.length > 0 && !filtered.length && (
              <p role="status" className="p-4 text-xs text-muted-foreground">
                No profiles match “{query}”.
              </p>
            )}
          </div>
        </nav>
        <div className="studio-agents-detail studio-agent-editor min-w-0">
          {selected ? (
            <>
              <div className="studio-agent-profile-header flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  <AgentAvatar
                    provider={selected.provider}
                    harness={selected}
                    customIcon={selected.icon}
                    className="size-5 shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <h3 className="truncate text-sm font-semibold" title={selected.name}>
                      {selected.name}
                    </h3>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                      <SettingSource
                        label={selected.name}
                        origin={{ source: local ? scope : origin, overridden: !!local }}
                      />
                      <span>
                        {local
                          ? `Set at ${settingsScopeLabels[scope]}`
                          : origin === 'built-in'
                            ? 'Built-in profile'
                            : `Inherited from ${settingsScopeLabels[origin]}`}
                      </span>
                    </div>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Duplicate ${selected.name}`}
                    title="Duplicate as a new profile"
                    disabled={!connected || busy}
                    onClick={() =>
                      setEditing({ ...selected, id: randomUUID(), name: `${selected.name} copy` })
                    }
                  >
                    <Copy size={14} />
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Favorite ${selected.name}`}
                    title={
                      scope === 'global'
                        ? 'Favorite across all computers: show first in the composer'
                        : 'Favorite: show first in the composer'
                    }
                    aria-pressed={isAgentFavorite(selected.id)}
                    className={isAgentFavorite(selected.id) ? 'text-status-warning' : undefined}
                    disabled={!connected || busy}
                    onClick={() => toggleFavorite(selected)}
                  >
                    <Star size={14} fill={isAgentFavorite(selected.id) ? 'currentColor' : 'none'} />
                  </Button>
                  {local && (
                    <Button
                      size="sm"
                      variant="outline"
                      title={
                        inheritedSelected
                          ? `Remove the ${settingsScopeLabels[scope]} override`
                          : 'Delete this profile'
                      }
                      disabled={!connected || busy}
                      onClick={async () => {
                        if (
                          !inheritedSelected &&
                          !(await confirm({
                            title: `Delete “${selected.name}”?`,
                            description: 'Existing threads keep their configuration.',
                            confirmLabel: 'Delete profile',
                            destructive: true,
                          }))
                        )
                          return
                        void save(own.filter((entry) => entry.id !== selected.id))
                          .then(() =>
                            setNotice(
                              inheritedSelected
                                ? `${selected.name} now uses the inherited configuration.`
                                : '',
                            ),
                          )
                          .catch((error: unknown) => setError(message(error)))
                      }}
                    >
                      {inheritedSelected ? (
                        <RotateCcw className="size-3.5" aria-hidden="true" />
                      ) : (
                        <Trash2 className="size-3.5" aria-hidden="true" />
                      )}
                      {inheritedSelected ? uiText('Reset') : uiText('Delete')}
                    </Button>
                  )}
                </div>
              </div>
              <AgentEditor
                shared={sharedScope}
                key={JSON.stringify(selected)}
                initial={selected}
                creating={false}
                inline
                fixedProvider={!!builtInAgentDefinition(selected.id)}
                onDirtyChange={setDirty}
                computerName={settingsScopeLabels[scope]}
                notice={notice}
                topContent={
                  <div className="divide-y divide-border/50 border-b border-border/50">
                    <ProviderCheck
                      key={JSON.stringify(selected)}
                      agent={selected}
                      repositoryId={repository?.id}
                      settingsScope={scope}
                      inline
                    />
                    <div className="px-5 py-2.5">
                      <Disclosure title="Profile inheritance">
                        <div className="space-y-2 pb-1 pt-2">
                          <p className="text-xs leading-relaxed text-muted-foreground">
                            {local
                              ? `Customized at ${settingsScopeLabels[scope]}. ${inheritedSelected ? 'Reset removes this override and restores the inherited configuration.' : 'This profile was created here; more specific levels can still override it.'}`
                              : `Using the ${origin === 'built-in' ? 'built-in' : settingsScopeLabels[origin]} configuration. Saving creates an override at ${settingsScopeLabels[scope]}; Reset then restores the inherited one.`}
                          </p>
                          {builtInAgentDefinition(selected.id) && (
                            <p className="text-xs text-muted-foreground">
                              {builtInAgentDefinition(selected.id)?.description}
                            </p>
                          )}
                        </div>
                      </Disclosure>
                    </div>
                  </div>
                }
                onClose={() => {}}
                onSave={async (agent) => {
                  await save([...own.filter((entry) => entry.id !== agent.id), agent])
                  setNotice(`${agent.name} saved at ${settingsScopeLabels[scope]}.`)
                }}
              />
            </>
          ) : !settings ? (
            <div
              role="status"
              className="flex min-h-64 flex-1 flex-col items-center justify-center gap-2 p-6 text-center"
            >
              <h3 className="text-sm font-medium">
                {!connected
                  ? uiText('Computer offline')
                  : error
                    ? 'Profiles could not be loaded'
                    : uiText('Loading agent profiles…')}
              </h3>
              <p className="max-w-sm text-xs text-muted-foreground">
                {!connected
                  ? 'Reconnect this computer to view and edit its agent profiles.'
                  : error
                    ? 'Check the error below, then reload.'
                    : 'Reading saved profiles for this level.'}
              </p>
              {!connected && (
                <Button variant="outline" size="sm" onClick={onOpenRuntime}>
                  Open Devices & runtime
                </Button>
              )}
            </div>
          ) : (
            <div className="flex min-h-64 flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
              <h3 className="text-sm font-medium">Set up your first provider</h3>
              <p className="max-w-sm text-xs text-muted-foreground">
                Add a reusable configuration for an installed provider or an agent from the ACP
                registry.
              </p>
            </div>
          )}
        </div>
      </div>
      {error && (
        <p role="alert" className="flex flex-wrap items-center gap-2 text-xs text-destructive">
          {error}
          <Button
            variant="outline"
            size="sm"
            onClick={async () => {
              if (
                !dirty ||
                (await confirm({
                  title: 'Discard profile changes?',
                  description: 'Your unsaved agent configuration changes will be lost.',
                  confirmLabel: 'Discard changes',
                  destructive: true,
                }))
              )
                setRetry(retry + 1)
            }}
          >
            Reload profiles
          </Button>
        </p>
      )}
      {editing && (
        <AgentEditor
          shared={sharedScope}
          key={editing.id}
          initial={editing}
          creating
          computerName={settingsScopeLabels[scope]}
          onClose={() => setEditing(null)}
          onSave={async (agent) => {
            await save([...own.filter((entry) => entry.id !== agent.id), agent])
            setSelectedId(agent.id)
          }}
        />
      )}
    </section>
  )
}

const message = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause))
