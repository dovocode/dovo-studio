import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useApplicationState } from '@dovo/studio-core/state'
import { useEffect, useId, useRef, type ReactNode } from 'react'
import {
  Bot,
  Check,
  ChevronDown,
  Search,
  Star,
  Eye,
  EyeOff,
  Settings2,
  RefreshCw,
  Layers,
  SlidersHorizontal,
  WandSparkles,
  Zap,
  Rocket,
  X,
} from 'lucide-react'
import {
  providers,
  providerSchema,
  acpHarnessName,
  useWorkspace,
  type Agent,
  type TaskHarness,
} from '@dovo/studio-core'
import { changeHarnessProvider } from './harness-permissions'
import { AgentAvatar } from './agent-avatar'
import { Button } from './components/ui/button'
import { Input } from './components/ui/input'
import * as Popover from '@radix-ui/react-popover'
import { cn } from './lib/utils'
import { HarnessIcon } from './harness-icon'
import { useHarnessCatalog } from './harness-catalog'
import { useHarnessAvailability } from './use-harness-availability'
import {
  builtInAgentDefinition,
  harnessChoiceId,
  acpHarnessChoiceId,
  isAntigravityAcp,
  isNamedModelId,
  modelCatalogChoices,
  modelDisplayName,
  changeModelSettings,
} from '@dovo/protocol'
import { modelPreferenceKey, runtimeDefaultsSchema, type RuntimeDefaults } from '@dovo/protocol'
const modelModeIcons = { inherit: Layers, auto: SlidersHorizontal, smart: WandSparkles }
const favoritesKey = 'dovo:model-favorites'
type PickerItem = {
  id: string
  name: string
  provider: TaskHarness['provider']
  hidden?: boolean
  agent?: Agent
  installationId?: string
  sourceAgentId?: string
}
/** `harness:claude` or `agent:<id>`, as a short label for a sandbox note. */
function harnessNoteLabel(id: string) {
  const [kind, value = id] = id.split(':')
  return kind === 'harness' && value in providers
    ? providers[value as keyof typeof providers].short
    : value
}

export function ComposerModelPicker({
  value,
  disabled,
  onChange,
  onConfigure,
  agents,
  selectedAgent,
  onSelectAgent,
  onUseHarness,
  lockedProvider,
  lockedInstallationId,
  repositoryId,
  modelSelection,
  onSelectMode,
  automaticModesEnabled = false,
  modelsOnly = false,
  settings,
  footer,
  effortLabel,
  fast = false,
  sandboxed = false,
}: {
  /** The thread runs in a container sandbox. */
  sandboxed?: boolean
  settings?: ReactNode
  footer?: ReactNode
  effortLabel?: string
  fast?: boolean
  automaticModesEnabled?: boolean
  modelsOnly?: boolean
  modelSelection?: 'inherit' | 'auto' | 'smart'
  onSelectMode?: (mode: 'inherit' | 'auto' | 'smart') => Promise<boolean>
  agents: readonly Agent[]
  selectedAgent?: Agent
  onSelectAgent: (agentId: string) => Promise<boolean>
  onUseHarness: (harness: TaskHarness) => Promise<boolean>
  lockedProvider?: TaskHarness['provider']
  lockedInstallationId?: string
  repositoryId?: string
  value: TaskHarness
  disabled: boolean
  onChange: (next: TaskHarness) => Promise<boolean>
  onConfigure: () => void
}) {
  const uiText = useInterfaceText()

  const ModeIcon = modelSelection ? modelModeIcons[modelSelection] : undefined
  const { snapshot, request } = useWorkspace()
  const installations = snapshot?.acpInstallations ?? []
  const [open, setOpen] = useApplicationState(false)
  const searchRef = useRef<HTMLInputElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const [boundary, setBoundary] = useApplicationState<{
    left: number
    right: number
    width: number
  } | null>(null)
  const settingsRef = useRef<HTMLDivElement>(null)
  const [choosing, setChoosing] = useApplicationState(false)
  const choosingRef = useRef(false)
  const availability = useHarnessAvailability(repositoryId, open, agents, true, sandboxed)
  const [provider, setProvider] = useApplicationState(value.provider)
  const [installationId, setInstallationId] = useApplicationState(value.acpInstallationId)
  const [browsedAgentId, setBrowsedAgentId] = useApplicationState<string | undefined>(undefined)
  const [mode, setMode] = useApplicationState<'models' | 'favorites' | 'agents'>('models')
  const [query, setQuery] = useApplicationState('')
  const [active, setActive] = useApplicationState(0)
  const [legacy, setLegacy] = useApplicationState(false)
  const [legacyFavorites, setLegacyFavorites] = useApplicationState<string[]>(() => {
    try {
      return localStorage.getItem(favoritesKey)?.split('\n').filter(Boolean) ?? []
    } catch {
      return []
    }
  })
  const [storageError, setStorageError] = useApplicationState('')
  const [savedPreferences, setSavedPreferences] =
    useApplicationState<RuntimeDefaults['modelPreferences']>(undefined)
  const [manageModels, setManageModels] = useApplicationState(false)
  const snapshotPreferences = JSON.stringify(snapshot?.defaults?.modelPreferences ?? {})
  useEffect(() => setSavedPreferences(undefined), [snapshotPreferences])
  const preferences = savedPreferences ?? snapshot?.defaults?.modelPreferences ?? {}
  const favorites = [
    ...new Set([
      ...legacyFavorites.filter((key) => preferences[key]?.favorite !== false),
      ...Object.keys(preferences).filter((key) => preferences[key].favorite),
    ]),
  ]
  const itemKey = (item: PickerItem) =>
    item.agent
      ? `agent:${item.id}`
      : modelPreferenceKey(item.provider, item.id, item.installationId)
  const itemAvailable = (item: PickerItem) =>
    availability.available.has(
      item.agent
        ? `agent:${item.agent.id}`
        : item.sourceAgentId
          ? `agent:${item.sourceAgentId}`
          : harnessChoiceId({ provider: item.provider, acpInstallationId: item.installationId }),
    )
  const savePreference = async (
    key: string,
    change: { favorite?: boolean; disabled?: boolean },
  ) => {
    try {
      const result = await request(
        '/api/agents/models/preference',
        { key, ...change },
        runtimeDefaultsSchema,
      )
      setSavedPreferences(result.modelPreferences)
      if (change.favorite !== undefined) {
        const next = legacyFavorites.filter((entry) => entry !== key)
        setLegacyFavorites(next)
        localStorage.setItem(favoritesKey, next.join('\n'))
      }
      setStorageError('')
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : String(error))
    }
  }
  const availableProviders = providerSchema.literals.filter(
    (p) =>
      availability.available.has(`harness:${p}`) &&
      (!lockedProvider || p === lockedProvider) &&
      (p !== 'acp' || lockedInstallationId === undefined || lockedInstallationId === ''),
  )
  const namedAcpAgents = agents.filter(
    (agent) =>
      agent.provider === 'acp' &&
      availability.available.has(`agent:${agent.id}`) &&
      (!lockedProvider || lockedProvider === 'acp') &&
      (lockedInstallationId === undefined ||
        (agent.acpInstallationId ?? '') === lockedInstallationId),
  )
  const availableInstallations = installations.filter(
    (installation) =>
      availability.available.has(acpHarnessChoiceId(installation.id)) &&
      (!lockedProvider || lockedProvider === 'acp') &&
      (lockedInstallationId === undefined || lockedInstallationId === installation.id),
  )
  const browsedAgent = namedAcpAgents.find((agent) => agent.id === browsedAgentId)
  const selectedAvailable = availability.available.has(
    harnessChoiceId({ provider, acpInstallationId: installationId }),
  )
  const activeProvider =
    browsedAgent?.provider ??
    lockedProvider ??
    (selectedAvailable
      ? provider
      : (availableProviders[0] ?? (availableInstallations.length ? 'acp' : provider)))
  const activeInstallationId = browsedAgent
    ? browsedAgent.acpInstallationId
    : selectedAvailable
      ? installationId
      : activeProvider === 'acp'
        ? availableInstallations[0]?.id
        : undefined
  const selectedHarness =
    browsedAgent && browsedAgent.id !== selectedAgent?.id
      ? browsedAgent
      : activeProvider === value.provider &&
          (activeProvider !== 'acp' || activeInstallationId === value.acpInstallationId)
        ? value
        : activeProvider === 'acp' && activeInstallationId
          ? {
              ...changeHarnessProvider(value, 'acp'),
              acpInstallationId: activeInstallationId,
              model: '',
              reasoning: '',
              acpMode: undefined,
              acpConfig: undefined,
            }
          : changeHarnessProvider(value, activeProvider)
  const harnessAvailable = availability.available.has(
    browsedAgent ? `agent:${browsedAgent.id}` : harnessChoiceId(selectedHarness),
  )
  const {
    catalog,
    loading,
    error,
    refresh: refreshCatalog,
  } = useHarnessCatalog(selectedHarness, open && mode === 'models' && harnessAvailable)
  const selectedCatalog = useHarnessCatalog(value, true)
  useEffect(() => {
    setProvider(value.provider)
    setInstallationId(value.acpInstallationId)
  }, [value.provider, value.acpInstallationId])
  const listId = useId()
  const items: PickerItem[] = !open
    ? []
    : mode === 'agents'
      ? agents.map((agent) => ({
          id: agent.id,
          name: agent.name,
          provider: agent.provider,
          hidden: false,
          agent,
        }))
      : mode === 'favorites'
        ? favorites.flatMap<PickerItem>((key) => {
            if (key.startsWith('agent:')) {
              const agent = agents.find((entry) => entry.id === key.slice(6))
              return agent
                ? [
                    {
                      id: agent.id,
                      name: agent.name,
                      provider: agent.provider,
                      agent,
                      hidden: false,
                    },
                  ]
                : []
            }
            const provider = providerSchema.literals.find((p) => key.startsWith(`${p}:`))
            const installation =
              provider === 'acp'
                ? installations.find((entry) => key.startsWith(`acp:${entry.id}:`))
                : undefined
            return provider
              ? [
                  {
                    id: key.slice(
                      installation ? `acp:${installation.id}:`.length : provider.length + 1,
                    ),
                    name:
                      modelDisplayName(
                        key.slice(
                          installation ? `acp:${installation.id}:`.length : provider.length + 1,
                        ),
                      ) || 'Provider default',
                    provider,
                    installationId: installation?.id,
                    hidden: false,
                  },
                ]
              : []
          })
        : [
            ...modelCatalogChoices(catalog?.models ?? []).map((model) => ({
              ...model,
              provider: activeProvider,
              installationId: selectedHarness.acpInstallationId,
              sourceAgentId: browsedAgent?.id,
            })),
            ...(query.trim() && !catalog?.models.some((m) => m.id === query.trim())
              ? [
                  {
                    id: query.trim(),
                    name: `Use custom model “${query.trim()}”`,
                    provider: activeProvider,
                    installationId: selectedHarness.acpInstallationId,
                    sourceAgentId: browsedAgent?.id,
                    hidden: false,
                  },
                ]
              : []),
          ]
  const filtered = items.filter(
    (item) =>
      (item.agent || isNamedModelId(item.id, item.provider)) &&
      itemAvailable(item) &&
      ((mode === 'models' && manageModels) || !preferences[itemKey(item)]?.disabled) &&
      (!lockedProvider || item.provider === lockedProvider) &&
      (lockedInstallationId === undefined ||
        (item.installationId ?? item.agent?.acpInstallationId ?? '') === lockedInstallationId) &&
      (legacy ||
        !item.hidden ||
        query.trim() ||
        (item.provider === value.provider && item.id === value.model)) &&
      `${item.name} ${item.id} ${item.agent?.model ?? ''} ${(item.agent && acpHarnessName(item.agent, installations)) || providers[item.provider].short}`
        .toLowerCase()
        .includes(query.toLowerCase().trim()),
  )
  filtered.sort(
    (a, b) => Number(favorites.includes(itemKey(b))) - Number(favorites.includes(itemKey(a))),
  )
  const applyChoice = async (item: (typeof items)[number]) => {
    if (
      disabled ||
      !itemAvailable(item) ||
      preferences[itemKey(item)]?.disabled ||
      (lockedProvider && item.provider !== lockedProvider) ||
      (lockedInstallationId !== undefined &&
        (item.installationId ?? item.agent?.acpInstallationId ?? '') !== lockedInstallationId)
    )
      return
    if (item.agent) {
      await onSelectAgent(item.agent.id)
      return
    }
    const sameHarness =
      item.provider === value.provider &&
      (item.provider !== 'acp' || item.installationId === value.acpInstallationId)
    const usesBrowsedCatalog =
      mode === 'models' &&
      item.provider === selectedHarness.provider &&
      item.installationId === selectedHarness.acpInstallationId
    const otherAgent = !!item.sourceAgentId && item.sourceAgentId !== selectedAgent?.id
    const base = usesBrowsedCatalog
      ? selectedHarness
      : sameHarness
        ? value
        : {
            ...changeHarnessProvider(value, item.provider),
            acpInstallationId: item.installationId,
          }
    const next = changeModelSettings(
      base,
      { model: item.id },
      usesBrowsedCatalog ? catalog : sameHarness ? selectedCatalog.catalog : undefined,
    )
    const saved = await (otherAgent ? onUseHarness(next) : onChange(next))
    if (saved && settings) {
      requestAnimationFrame(() =>
        settingsRef.current
          ?.querySelector<HTMLButtonElement>(
            'button[tabindex="0"]:not(:disabled), button[data-choice-picker]:not(:disabled)',
          )
          ?.focus(),
      )
    }
  }
  const choose = async (item: PickerItem) => {
    if (disabled || choosingRef.current) return
    choosingRef.current = true
    setChoosing(true)
    try {
      await applyChoice(item)
    } finally {
      choosingRef.current = false
      setChoosing(false)
    }
  }
  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (next) {
          const pane = triggerRef.current?.closest<HTMLElement>('[data-conversation-boundary]')
          const bounds = pane?.getBoundingClientRect()
          setBoundary(
            bounds && bounds.width >= 360
              ? { left: bounds.left, right: bounds.right, width: bounds.width }
              : null,
          )
        }
        setProvider(value.provider)
        setInstallationId(value.acpInstallationId)
        setBrowsedAgentId(selectedAgent?.provider === 'acp' ? selectedAgent.id : undefined)
        setMode(selectedAgent ? 'agents' : 'models')
        setQuery('')
        setActive(0)
      }}
    >
      <Popover.Trigger asChild>
        <Button
          type="button"
          variant="ghost"
          disabled={disabled}
          aria-label="Choose agent and model"
          ref={triggerRef}
          title={
            modelSelection
              ? { inherit: 'Inherit', auto: 'Tune', smart: 'Maestro' }[modelSelection]
              : undefined
          }
          className="h-8 min-w-0 max-w-64 gap-1.5 rounded-lg px-2 text-xs font-normal"
        >
          {ModeIcon ? (
            <ModeIcon className="size-4 shrink-0" aria-hidden="true" />
          ) : (
            <AgentAvatar
              provider={value.provider}
              harness={selectedAgent ?? value}
              customIcon={
                selectedAgent && !builtInAgentDefinition(selectedAgent.id)
                  ? (selectedAgent.icon ?? 'bot')
                  : selectedAgent?.icon
              }
            />
          )}
          <span className="truncate">
            {modelSelection ? (
              { inherit: 'Inherit', auto: 'Tune', smart: 'Maestro' }[modelSelection]
            ) : (
              <>
                {selectedAgent &&
                  !builtInAgentDefinition(selectedAgent.id) &&
                  `${selectedAgent.name} · `}
                {selectedCatalog.modelName ||
                  value.model ||
                  acpHarnessName(selectedAgent ?? value, installations) ||
                  selectedAgent?.name ||
                  providers[value.provider].short}
              </>
            )}
          </span>
          {settings && (
            <span className="flex shrink-0 items-center gap-1 font-light text-foreground/75">
              {fast && <Zap className="size-3 fill-current" aria-hidden="true" />}
              {effortLabel === 'ultra' && <Rocket className="size-3" aria-hidden="true" />}
              {effortLabel
                ? ({
                    auto: 'Auto',
                    low: 'Low',
                    medium: 'Medium',
                    high: 'High',
                    xhigh: 'Extra High',
                    max: 'Max',
                    ultra: 'Ultra',
                    minimal: 'Minimal',
                    none: 'None',
                  }[effortLabel] ?? effortLabel)
                : 'Default'}
            </span>
          )}
          <ChevronDown className="size-3 shrink-0 text-muted-foreground" />
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="top"
          align="start"
          sideOffset={8}
          collisionPadding={{
            top: 12,
            bottom: 12,
            left: boundary ? boundary.left + 12 : 12,
            right: boundary ? window.innerWidth - boundary.right + 12 : 12,
          }}
          style={{ maxWidth: boundary ? boundary.width - 24 : undefined }}
          onOpenAutoFocus={(event) => {
            event.preventDefault()
            searchRef.current?.focus()
          }}
          className="studio-menu-surface z-50 flex max-h-[min(38rem,var(--radix-popover-content-available-height))] w-[min(25rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-2xl border bg-[var(--studio-floating-fill)] text-popover-foreground"
          data-model-picker=""
          aria-label="Choose agent and model"
        >
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain">
            <div className="flex shrink-0 flex-col">
              <div className="grid gap-2 border-b px-3 py-2.5">
                <div
                  role="group"
                  aria-label="Harnesses"
                  className="flex flex-wrap items-center gap-1"
                >
                  <span className="w-full text-[0.6875rem] font-medium text-muted-foreground">
                    Harness
                  </span>
                  {availableProviders.map((p) => (
                    <Button
                      key={p}
                      type="button"
                      variant="ghost"
                      aria-label={`${providers[p].short} models`}
                      aria-pressed={
                        mode === 'models' &&
                        !browsedAgent &&
                        p === activeProvider &&
                        !activeInstallationId
                      }
                      title={`${providers[p].short} · available on this computer`}
                      className={cn(
                        'h-7 gap-1.5 px-2 text-xs',
                        mode === 'models' &&
                          !browsedAgent &&
                          p === activeProvider &&
                          !activeInstallationId &&
                          (modelSelection ? 'bg-accent' : 'bg-accent text-foreground'),
                      )}
                      onClick={() => {
                        setProvider(p)
                        setBrowsedAgentId(undefined)
                        setInstallationId(undefined)
                        setMode('models')
                        setActive(0)
                        setQuery('')
                      }}
                    >
                      <HarnessIcon provider={p} className="size-4" />
                      <span className="truncate">{providers[p].short}</span>
                    </Button>
                  ))}
                  {namedAcpAgents.map((agent) => (
                    <Button
                      key={`agent:${agent.id}`}
                      type="button"
                      variant="ghost"
                      aria-label={`${agent.name} models`}
                      aria-pressed={mode === 'models' && browsedAgent?.id === agent.id}
                      disabled={disabled || choosing}
                      title={agent.name}
                      className={cn(
                        'h-7 gap-1.5 px-2 text-xs',
                        mode === 'models' &&
                          browsedAgent?.id === agent.id &&
                          'bg-accent text-foreground',
                      )}
                      onClick={async () => {
                        await choose({
                          id: agent.id,
                          name: agent.name,
                          provider: agent.provider,
                          agent,
                          hidden: false,
                        })
                        setBrowsedAgentId(agent.id)
                        setProvider('acp')
                        setInstallationId(agent.acpInstallationId)
                        setMode('models')
                        setQuery('')
                        setActive(0)
                      }}
                    >
                      <HarnessIcon provider={agent.provider} harness={agent} className="size-4" />
                      {agent.name}
                    </Button>
                  ))}
                  {availableInstallations.map((installation) => (
                    <Button
                      key={installation.id}
                      type="button"
                      variant="ghost"
                      aria-label={`${installation.name} models`}
                      aria-pressed={
                        mode === 'models' &&
                        !browsedAgent &&
                        activeProvider === 'acp' &&
                        activeInstallationId === installation.id
                      }
                      title={installation.name}
                      className={cn(
                        'h-7 min-w-0 gap-1.5 px-2 text-xs',
                        mode === 'models' &&
                          !browsedAgent &&
                          activeProvider === 'acp' &&
                          activeInstallationId === installation.id &&
                          (modelSelection ? 'bg-accent' : 'bg-accent text-foreground'),
                      )}
                      onClick={() => {
                        setProvider('acp')
                        setBrowsedAgentId(undefined)
                        setInstallationId(installation.id)
                        setMode('models')
                        setActive(0)
                        setQuery('')
                      }}
                    >
                      <HarnessIcon
                        provider={isAntigravityAcp(installation.id, '', []) ? 'antigravity' : 'acp'}
                        className="size-4"
                      />
                      <span className="max-w-36 truncate">{installation.name}</span>
                    </Button>
                  ))}
                </div>
                {onSelectMode && (
                  <div
                    role="group"
                    aria-label="Automatic model selection"
                    className="flex flex-wrap items-center gap-1"
                  >
                    <span className="w-full text-[0.6875rem] font-medium text-muted-foreground">
                      Selection
                    </span>
                    {onSelectMode &&
                      (
                        [
                          'inherit',
                          ...(automaticModesEnabled ? (['auto', 'smart'] as const) : []),
                        ] as const
                      ).map((mode) => {
                        const Icon = modelModeIcons[mode]
                        return (
                          <Button
                            key={mode}
                            aria-label={
                              { inherit: 'Inherit', auto: 'Tune', smart: 'Maestro' }[mode]
                            }
                            title={{ inherit: 'Inherit', auto: 'Tune', smart: 'Maestro' }[mode]}
                            disabled={disabled || choosing}
                            type="button"
                            variant="ghost"
                            className={cn(
                              'h-7 gap-1.5 px-2 text-xs',
                              modelSelection === mode && 'bg-accent text-foreground',
                            )}
                            aria-pressed={modelSelection === mode}
                            onClick={async () => {
                              await onSelectMode(mode)
                            }}
                          >
                            <Icon className="size-4 shrink-0" aria-hidden="true" />
                            <span className="truncate">
                              {{ inherit: 'Inherit', auto: 'Tune', smart: 'Maestro' }[mode]}
                            </span>
                          </Button>
                        )
                      })}
                  </div>
                )}
              </div>
              <div className="flex min-w-0 shrink-0 flex-col px-3 py-2">
                <div
                  role="group"
                  aria-label="Model selection"
                  className="mb-2 flex w-fit max-w-full items-center gap-0.5 rounded-lg bg-muted/50 p-0.5"
                >
                  <Button
                    type="button"
                    variant="ghost"
                    aria-label="All models"
                    aria-pressed={mode === 'models'}
                    className={cn(
                      'h-7 gap-1.5 px-2 text-xs',
                      mode === 'models' && 'bg-background shadow-sm',
                    )}
                    onClick={() => {
                      setMode('models')
                      setQuery('')
                      setActive(0)
                    }}
                  >
                    {uiText('Models')}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    title="Favorites"
                    aria-label="Favorite models"
                    aria-pressed={mode === 'favorites'}
                    onClick={() => {
                      setMode('favorites')
                      setQuery('')
                      setActive(0)
                    }}
                    className={cn(
                      'h-7 gap-1.5 px-2 text-xs',
                      mode === 'favorites' && 'bg-background shadow-sm',
                    )}
                  >
                    <Star className="size-3.5 shrink-0" aria-hidden="true" />
                    <span className="truncate">Favorites</span>
                  </Button>
                  {!modelsOnly && (
                    <Button
                      type="button"
                      variant="ghost"
                      aria-label="Custom configurations"
                      title="Custom configurations"
                      aria-pressed={mode === 'agents'}
                      className={cn(
                        'h-7 gap-1.5 px-2 text-xs',
                        mode === 'agents' && 'bg-background shadow-sm',
                      )}
                      onClick={() => {
                        setMode('agents')
                        setQuery('')
                        setActive(0)
                      }}
                    >
                      <Bot className="size-3.5 shrink-0" aria-hidden="true" />
                      <span className="truncate">Custom agents</span>
                    </Button>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-2 border-b pb-2">
                  <div className="relative min-w-0 flex-1">
                    <Search className="absolute left-2 top-2.5 size-4 text-muted-foreground" />
                    <Input
                      ref={searchRef}
                      aria-label={mode === 'agents' ? 'Search configurations' : 'Search models'}
                      role="combobox"
                      aria-expanded="true"
                      aria-controls={listId}
                      aria-activedescendant={
                        filtered.length
                          ? `${listId}-${Math.min(active, filtered.length - 1)}`
                          : undefined
                      }
                      placeholder={mode === 'agents' ? 'Search configurations…' : 'Search models…'}
                      value={query}
                      onChange={(event) => {
                        setQuery(event.target.value)
                        setActive(0)
                      }}
                      className="h-9 rounded-lg bg-transparent pl-8 shadow-none focus-visible:border-ring focus-visible:outline-1! focus-visible:outline-offset-0! focus-visible:ring-0"
                      onKeyDown={(event) => {
                        if (event.nativeEvent.isComposing || event.keyCode === 229) return
                        if (
                          event.key === 'ArrowRight' &&
                          !event.altKey &&
                          !event.ctrlKey &&
                          !event.metaKey &&
                          event.currentTarget.selectionStart === query.length &&
                          settings
                        ) {
                          const target = settingsRef.current?.querySelector<HTMLButtonElement>(
                            'button[tabindex="0"]:not(:disabled), button[data-choice-picker]:not(:disabled)',
                          )
                          if (target) {
                            event.preventDefault()
                            target.focus()
                          }
                        } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                          event.preventDefault()
                          const next =
                            (active + (event.key === 'ArrowDown' ? 1 : -1) + filtered.length) %
                            Math.max(filtered.length, 1)
                          setActive(next)
                          document.getElementById(`${listId}-${next}`)?.scrollIntoView({
                            block: 'nearest',
                          })
                        } else if (event.key === 'Enter' && filtered[active]) {
                          event.preventDefault()
                          void choose(filtered[active])
                        }
                      }}
                    />
                  </div>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="size-7 shrink-0"
                    aria-label="Refresh providers and models"
                    disabled={availability.loading || loading}
                    onClick={() => {
                      availability.refresh()
                      refreshCatalog()
                    }}
                  >
                    <RefreshCw
                      className={cn(
                        'size-3.5',
                        (availability.loading || loading) && 'animate-spin',
                      )}
                    />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-7 shrink-0"
                    aria-label="Close model picker"
                    onClick={() => setOpen(false)}
                  >
                    <X className="size-3.5" />
                  </Button>
                </div>
                {selectedAgent &&
                  harnessAvailable &&
                  mode !== 'agents' &&
                  activeProvider === selectedAgent.provider && (
                    <div className="mb-2 flex items-center justify-between gap-2 rounded-lg bg-accent/30 px-2 py-1.5">
                      <span className="min-w-0 truncate text-xs text-muted-foreground">
                        For {selectedAgent.name}
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 shrink-0 px-2 text-xs"
                        disabled={disabled}
                        onClick={async () => {
                          await onUseHarness(selectedHarness)
                        }}
                      >
                        Use{' '}
                        {acpHarnessName(selectedHarness, installations) ??
                          providers[activeProvider].short}{' '}
                        directly
                      </Button>
                    </div>
                  )}
                <div
                  id={listId}
                  role="listbox"
                  aria-label={mode === 'agents' ? 'Configurations' : 'Models'}
                  className="max-h-40 shrink-0 overflow-y-auto overscroll-contain py-1.5"
                >
                  {filtered.map((item, index) => {
                    const key = itemKey(item)
                    const favorite = favorites.includes(key)
                    const selected = item.agent
                      ? item.agent.id === selectedAgent?.id
                      : item.provider === value.provider &&
                        item.id === value.model &&
                        (item.provider !== 'acp' || item.installationId === value.acpInstallationId)
                    return (
                      <div
                        key={key}
                        className={cn(
                          'group/model flex items-center rounded-md',
                          selected ? 'bg-accent' : index === active && 'bg-accent/40',
                        )}
                      >
                        <button
                          type="button"
                          role="option"
                          aria-selected={selected}
                          id={`${listId}-${index}`}
                          data-value={item.id}
                          disabled={disabled || choosing || !!preferences[key]?.disabled}
                          className="min-w-0 flex-1 px-2 py-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          onMouseEnter={() => setActive(index)}
                          onClick={() => void choose(item)}
                        >
                          <span className="flex items-center gap-2 text-[0.8125rem]">
                            {item.agent && (
                              <AgentAvatar
                                provider={item.provider}
                                harness={item.agent}
                                customIcon={
                                  builtInAgentDefinition(item.agent.id)
                                    ? item.agent.icon
                                    : (item.agent.icon ?? 'bot')
                                }
                              />
                            )}
                            <span className="min-w-0 flex-1 truncate">{item.name}</span>
                            {selected && <Check className="size-3 shrink-0" />}
                          </span>
                          {item.agent && (
                            <span className="mt-1 block truncate text-xs text-muted-foreground">
                              {acpHarnessName(item.agent, installations) ??
                                providers[item.provider].short}{' '}
                              · {modelDisplayName(item.agent.model) || 'Default model'}
                            </span>
                          )}
                        </button>
                        {!item.agent && manageModels && (
                          <button
                            type="button"
                            aria-label={`${preferences[key]?.disabled ? 'Enable' : 'Disable'} ${item.name}`}
                            aria-pressed={!!preferences[key]?.disabled}
                            className="mr-2 rounded p-1 text-muted-foreground"
                            onClick={() =>
                              void savePreference(key, { disabled: !preferences[key]?.disabled })
                            }
                          >
                            {preferences[key]?.disabled ? (
                              <EyeOff className="size-3.5" />
                            ) : (
                              <Eye className="size-3.5" />
                            )}
                          </button>
                        )}
                        <button
                          type="button"
                          aria-label={`${favorite ? 'Unfavorite' : 'Favorite'} ${item.name}`}
                          aria-pressed={favorite}
                          className={cn(
                            'mr-2 rounded p-1 text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring',
                            !favorite &&
                              'opacity-0 group-hover/model:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100',
                          )}
                          onClick={() => void savePreference(key, { favorite: !favorite })}
                        >
                          <Star className={cn('size-3.5', favorite && 'fill-current')} />
                        </button>
                      </div>
                    )
                  })}
                  {!filtered.length && (
                    <p className="p-6 text-center text-xs text-muted-foreground">
                      {availability.loading
                        ? 'Checking available providers…'
                        : !availability.available.size
                          ? 'No providers ready on this computer. Install and sign in to a provider, then refresh.'
                          : mode === 'agents'
                            ? agents.length
                              ? 'No matching configurations.'
                              : 'Create configurations in Settings → Agents.'
                            : mode === 'favorites'
                              ? 'Star models to keep them here.'
                              : 'No models found.'}
                    </p>
                  )}
                  {mode === 'models' && catalog?.models.some((model) => model.hidden) && (
                    <Button
                      type="button"
                      variant="ghost"
                      className="w-full justify-between text-xs"
                      onClick={() => setLegacy(!legacy)}
                    >
                      Legacy models
                      <ChevronDown className={cn('size-3', legacy && 'rotate-180')} />
                    </Button>
                  )}
                </div>
                {lockedProvider && (
                  <p className="sr-only">
                    This conversation uses {providers[lockedProvider].short}. Choose models or
                    custom agents using the same provider.
                  </p>
                )}
                {loading && mode === 'models' && (
                  <p role="status" className="p-2 text-xs text-muted-foreground">
                    Loading provider models…
                  </p>
                )}
                {availability.sandboxNotes.map((item) => (
                  <p
                    key={item.id}
                    role="note"
                    className={cn(
                      'p-2 text-xs',
                      item.supported ? 'text-muted-foreground' : 'text-destructive',
                    )}
                  >
                    {uiText('Sandbox')} · {harnessNoteLabel(item.id)}: {item.note}
                  </p>
                ))}
                {availability.error && (
                  <p role="alert" className="p-2 text-xs text-destructive">
                    Could not check available providers: {availability.error}
                  </p>
                )}
                {((mode === 'models' && error) || storageError) && (
                  <p role="alert" className="p-2 text-xs text-destructive">
                    {(mode === 'models' && error) || storageError}
                  </p>
                )}
                {(mode === 'models' || !modelsOnly) && (
                  <div className="mt-auto flex shrink-0 flex-wrap items-center justify-between gap-1 border-t pt-2">
                    {mode === 'models' && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-7 gap-2 text-xs"
                        title="Manage model visibility"
                        aria-label="Manage model visibility"
                        aria-pressed={manageModels}
                        onClick={() => setManageModels(!manageModels)}
                      >
                        <Eye className="size-3.5" />
                        Model visibility
                      </Button>
                    )}
                    {!modelsOnly && (
                      <Button
                        type="button"
                        variant="ghost"
                        aria-label="Agent configuration"
                        title="Agent configuration"
                        disabled={disabled || choosing}
                        className="ml-auto h-7 gap-1.5 px-2 text-xs text-muted-foreground"
                        onClick={() => {
                          setOpen(false)
                          onConfigure()
                        }}
                      >
                        <Settings2 className="size-3.5" />
                        Agent settings
                      </Button>
                    )}
                  </div>
                )}
              </div>
            </div>
            {settings && (
              <div
                ref={settingsRef}
                data-model-picker-effort=""
                className="flex shrink-0 flex-col border-t"
                onKeyDown={(event) => {
                  if (event.key === 'ArrowLeft') {
                    event.preventDefault()
                    event.stopPropagation()
                    searchRef.current?.focus()
                  }
                }}
              >
                {settings}
              </div>
            )}
          </div>
          {footer && (
            <div
              className="grid shrink-0 gap-2 border-t px-3 py-2"
              role="group"
              aria-label="Speed and access"
            >
              {footer}
            </div>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
