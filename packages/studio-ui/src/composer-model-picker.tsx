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
  type Agent,
  type TaskHarness,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import { useSelectedWorkspace } from './workspace-selector'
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
  isAntigravityHarness,
  isNamedModelId,
  modelCatalogChoices,
  modelDisplayName,
  reasoningShortLabel,
  changeModelSettings,
  selectedCatalogModel,
} from '@dovo/protocol'
import {
  MODEL_SELECTION_DESCRIPTIONS,
  modelPreferenceKey,
  runtimeDefaultsSchema,
  type RuntimeDefaults,
} from '@dovo/protocol'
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
function harnessNoteLabel(id: string, agents: readonly Agent[] = []) {
  const colon = id.indexOf(':')
  const kind = colon >= 0 ? id.slice(0, colon) : ''
  const value = colon >= 0 ? id.slice(colon + 1) : id
  if (kind === 'harness' && value in providers)
    return providers[value as keyof typeof providers].short
  if (kind === 'agent') {
    const matched = agents.find((agent) => agent.id === value)
    if (matched?.name) return matched.name
    const preset = builtInAgentDefinition(value)
    if (preset?.name) return preset.name
  }
  return value
}

const selectModelPickerWorkspace = (store: WorkspaceContextValue) => ({
  installations: store.snapshot?.acpInstallations,
  modelPreferences: store.snapshot?.defaults?.modelPreferences,
  request: store.request,
  refreshRuntimes: store.refreshRuntimes,
})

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
  const {
    installations: snapshotInstallations,
    modelPreferences,
    request,
    refreshRuntimes,
  } = useSelectedWorkspace(selectModelPickerWorkspace)
  const installations = snapshotInstallations ?? []
  const [open, setOpen] = useApplicationState(false)
  const [hoverWarm, setHoverWarm] = useApplicationState(false)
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
  const availability = useHarnessAvailability(
    repositoryId,
    open || hoverWarm,
    agents,
    true,
    sandboxed,
  )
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
  const migratedLegacyFavorites = useRef(false)
  useEffect(() => {
    if (migratedLegacyFavorites.current || !legacyFavorites.length || !request) return
    migratedLegacyFavorites.current = true
    const toMigrate = [...legacyFavorites]
    void (async () => {
      const remaining: string[] = []
      let latest = savedPreferences
      for (const key of toMigrate) {
        try {
          const result = await request(
            '/api/agents/models/preference',
            { key, favorite: true },
            runtimeDefaultsSchema,
          )
          latest = result.modelPreferences
        } catch {
          remaining.push(key)
        }
      }
      if (latest) setSavedPreferences(latest)
      setLegacyFavorites(remaining)
      try {
        if (remaining.length) localStorage.setItem(favoritesKey, remaining.join('\n'))
        else localStorage.removeItem(favoritesKey)
      } catch {
        // Ignore storage errors.
      }
      void refreshRuntimes?.().catch(() => undefined)
    })()
  }, [
    legacyFavorites,
    refreshRuntimes,
    request,
    savedPreferences,
    setLegacyFavorites,
    setSavedPreferences,
  ])
  const [manageModels, setManageModels] = useApplicationState(false)
  const snapshotPreferences = JSON.stringify(modelPreferences ?? {})
  useEffect(() => setSavedPreferences(undefined), [snapshotPreferences])
  const preferences = savedPreferences ?? modelPreferences ?? {}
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
      void refreshRuntimes?.().catch(() => undefined)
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
  const browsedAgent =
    namedAcpAgents.find((agent) => agent.id === browsedAgentId) ??
    (browsedAgentId && selectedAgent?.id === browsedAgentId && selectedAgent.provider === 'acp'
      ? selectedAgent
      : undefined)
  const selectedAgentChoiceId =
    selectedAgent &&
    provider === selectedAgent.provider &&
    (installationId ?? '') === (selectedAgent.acpInstallationId ?? '')
      ? `agent:${selectedAgent.id}`
      : undefined
  const selectedAvailable =
    availability.loading ||
    !availability.available.size ||
    availability.available.has(harnessChoiceId({ provider, acpInstallationId: installationId })) ||
    (selectedAgentChoiceId ? availability.available.has(selectedAgentChoiceId) : false)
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
          (activeProvider !== 'acp' ||
            (activeInstallationId ?? '') === (value.acpInstallationId ?? ''))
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
  const harnessAvailable =
    availability.available.has(
      browsedAgent ? `agent:${browsedAgent.id}` : harnessChoiceId(selectedHarness),
    ) ||
    (selectedAgentChoiceId !== undefined &&
      activeProvider === value.provider &&
      (activeInstallationId ?? '') === (value.acpInstallationId ?? '') &&
      availability.available.has(selectedAgentChoiceId))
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
    setBrowsedAgentId(selectedAgent?.provider === 'acp' ? selectedAgent.id : undefined)
  }, [value.provider, value.acpInstallationId, selectedAgent?.id, selectedAgent?.provider])
  const listId = useId()
  const viewingSelectedHarness =
    activeProvider === value.provider &&
    (activeProvider !== 'acp' ||
      (activeInstallationId ?? '') === (value.acpInstallationId ?? '')) &&
    (!browsedAgent || browsedAgent.id === selectedAgent?.id)
  const catalogChoices = modelCatalogChoices(catalog?.models ?? [])
  const missingSavedCurrentModel =
    viewingSelectedHarness &&
    isNamedModelId(value.model, value.provider) &&
    !catalogChoices.some((model) => model.id === value.model)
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
            ...(missingSavedCurrentModel
              ? [
                  {
                    id: value.model,
                    name: selectedCatalog.modelName || modelDisplayName(value.model) || value.model,
                    provider: activeProvider,
                    installationId: selectedHarness.acpInstallationId,
                    sourceAgentId: browsedAgent?.id ?? selectedAgent?.id,
                    hidden: false,
                  },
                ]
              : []),
            ...catalogChoices.map((model) => ({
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
  const activeSelectedCatalog = selectedCatalog.catalog ?? (viewingSelectedHarness ? catalog : null)
  const resolvedSelectedModel = selectedCatalogModel(activeSelectedCatalog, value.model)
  const selectedModelId = resolvedSelectedModel?.id || value.model || ''
  const isItemSelected = (item: PickerItem) =>
    item.agent
      ? item.agent.id === selectedAgent?.id
      : item.provider === value.provider &&
        item.id === selectedModelId &&
        (item.provider !== 'acp' ||
          (item.installationId ?? '') === (value.acpInstallationId ?? '')) &&
        (!item.sourceAgentId || item.sourceAgentId === selectedAgent?.id)
  const selectedIndex = filtered.findIndex(isItemSelected)
  const userNavigated = useRef(false)
  useEffect(() => {
    if (!open) {
      userNavigated.current = false
      return
    }
    if (query || userNavigated.current || selectedIndex < 0) return
    setActive(selectedIndex)
    const frame = requestAnimationFrame(() => {
      document.getElementById(`${listId}-${selectedIndex}`)?.scrollIntoView({ block: 'nearest' })
    })
    return () => cancelAnimationFrame(frame)
  }, [
    open,
    query,
    selectedIndex,
    listId,
    mode,
    activeProvider,
    activeInstallationId,
    browsedAgentId,
  ])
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
  const harnessLabel =
    acpHarnessName(selectedAgent ?? value, installations) ||
    (value.provider === 'opencode' && selectedCatalog.catalog?.harness?.name) ||
    providers[value.provider].short
  const customAgentName =
    selectedAgent && !builtInAgentDefinition(selectedAgent.id) ? selectedAgent.name : ''
  const resolvedModelName =
    selectedCatalog.modelName || (value.model ? modelDisplayName(value.model) : '')
  const titlePrefix = [
    customAgentName,
    harnessLabel && harnessLabel !== customAgentName ? harnessLabel : '',
  ]
    .filter(Boolean)
    .join(' · ')
  const triggerPrimary = resolvedModelName || customAgentName || harnessLabel
  const showTriggerPrefix = !!resolvedModelName && !!customAgentName
  const effortText = effortLabel ? reasoningShortLabel(effortLabel) : ''
  const triggerTitle = modelSelection
    ? [
        { inherit: 'Inherit', auto: 'Tune', smart: 'Maestro' }[modelSelection],
        settings ? effortText : '',
      ]
        .filter(Boolean)
        .join(' · ')
    : [titlePrefix, resolvedModelName, settings ? effortText : ''].filter(Boolean).join(' · ')
  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setHoverWarm(false)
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
        setMode(
          selectedAgent &&
            selectedAgent.provider !== 'acp' &&
            !builtInAgentDefinition(selectedAgent.id)
            ? 'agents'
            : 'models',
        )
        setQuery('')
        setActive(0)
        userNavigated.current = false
      }}
    >
      <Popover.Trigger asChild>
        <Button
          type="button"
          variant="ghost"
          disabled={disabled}
          aria-label="Choose agent and model"
          ref={triggerRef}
          onPointerEnter={() => {
            if (!disabled && !open && !hoverWarm) setHoverWarm(true)
          }}
          onPointerLeave={() => {
            if (!open && hoverWarm) setHoverWarm(false)
          }}
          title={triggerTitle || undefined}
          className="h-8 min-w-0 shrink gap-1.5 rounded-lg px-2 text-xs font-normal"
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
                {showTriggerPrefix && (
                  <span className="text-foreground/70">{customAgentName} · </span>
                )}
                {triggerPrimary}
              </>
            )}
          </span>
          {settings && (fast || effortText) && (
            <span className="flex shrink-0 items-center gap-1 font-light text-foreground/75">
              {fast && <Zap className="size-3 fill-current" aria-hidden="true" />}
              {effortLabel === 'ultra' && <Rocket className="size-3" aria-hidden="true" />}
              {effortText || null}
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
          className="studio-menu-surface z-[var(--z-popover)] flex max-h-[min(42rem,var(--radix-popover-content-available-height))] w-[min(25rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-[var(--radius-overlay)] border border-border-default bg-[var(--studio-floating-fill)] text-ink-primary shadow-[var(--skin-shadow-elevation-4)]"
          data-model-picker=""
          aria-label="Choose agent and model"
        >
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain [scrollbar-gutter:auto]">
            <div className="flex flex-1 flex-col px-3 pt-3">
              <div className="flex shrink-0 items-center gap-1.5 pb-2.5">
                <div className="relative min-w-0 flex-1">
                  <Search
                    className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink-tertiary"
                    aria-hidden="true"
                  />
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
                      userNavigated.current = true
                      setQuery(event.target.value)
                      setActive(0)
                    }}
                    className="pl-8 pr-2.5 focus-visible:border-border-focus focus-visible:outline-none"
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
                        userNavigated.current = true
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
                  className="size-8 shrink-0 text-ink-secondary hover:text-ink-primary"
                  aria-label="Refresh providers and models"
                  disabled={availability.loading || loading}
                  onClick={() => {
                    availability.refresh()
                    refreshCatalog()
                  }}
                >
                  <RefreshCw
                    className={cn('size-3.5', (availability.loading || loading) && 'animate-spin')}
                  />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-8 shrink-0 text-ink-secondary hover:text-ink-primary"
                  aria-label="Close model picker"
                  onClick={() => setOpen(false)}
                >
                  <X className="size-3.5" />
                </Button>
              </div>
              <div className="flex shrink-0 flex-col gap-2 border-b border-border-hairline pb-2.5">
                <div
                  role="group"
                  aria-label="Model selection"
                  className="flex w-full items-center gap-0.5 rounded-[var(--radius-control)] border border-border-hairline bg-surface-inset p-0.5"
                >
                  <button
                    type="button"
                    aria-label="All models"
                    aria-pressed={mode === 'models'}
                    className={cn(
                      'inline-flex h-7 min-w-0 flex-auto items-center justify-center gap-1.5 whitespace-nowrap rounded-[var(--radius-inner)] px-2 text-xs transition-[background-color,color,box-shadow] duration-[var(--motion-instant)] ease-[var(--ease-tactile)] focus-visible:outline-[length:var(--focus-ring-width)] focus-visible:outline-offset-1 focus-visible:outline-border-focus',
                      mode === 'models'
                        ? 'bg-surface-l3 font-medium text-ink-primary shadow-[var(--skin-shadow-elevation-1)] ring-1 ring-inset ring-border-default'
                        : 'text-ink-secondary hover:bg-surface-l3/60 hover:text-ink-primary',
                    )}
                    onClick={() => {
                      setMode('models')
                      setQuery('')
                      setActive(0)
                    }}
                  >
                    <span className="truncate">{uiText('Models')}</span>
                  </button>
                  <button
                    type="button"
                    title="Favorites"
                    aria-label="Favorite models"
                    aria-pressed={mode === 'favorites'}
                    onClick={() => {
                      setMode('favorites')
                      setQuery('')
                      setActive(0)
                    }}
                    className={cn(
                      'inline-flex h-7 min-w-0 flex-auto items-center justify-center gap-1.5 whitespace-nowrap rounded-[var(--radius-inner)] px-2 text-xs transition-[background-color,color,box-shadow] duration-[var(--motion-instant)] ease-[var(--ease-tactile)] focus-visible:outline-[length:var(--focus-ring-width)] focus-visible:outline-offset-1 focus-visible:outline-border-focus',
                      mode === 'favorites'
                        ? 'bg-surface-l3 font-medium text-ink-primary shadow-[var(--skin-shadow-elevation-1)] ring-1 ring-inset ring-border-default'
                        : 'text-ink-secondary hover:bg-surface-l3/60 hover:text-ink-primary',
                    )}
                  >
                    <Star className="size-3 shrink-0" aria-hidden="true" />
                    <span className="truncate">Favorites</span>
                  </button>
                  {!modelsOnly && (
                    <button
                      type="button"
                      aria-label="Custom configurations"
                      title="Custom configurations"
                      aria-pressed={mode === 'agents'}
                      className={cn(
                        'inline-flex h-7 min-w-0 flex-auto items-center justify-center gap-1.5 whitespace-nowrap rounded-[var(--radius-inner)] px-2 text-xs transition-[background-color,color,box-shadow] duration-[var(--motion-instant)] ease-[var(--ease-tactile)] focus-visible:outline-[length:var(--focus-ring-width)] focus-visible:outline-offset-1 focus-visible:outline-border-focus',
                        mode === 'agents'
                          ? 'bg-surface-l3 font-medium text-ink-primary shadow-[var(--skin-shadow-elevation-1)] ring-1 ring-inset ring-border-default'
                          : 'text-ink-secondary hover:bg-surface-l3/60 hover:text-ink-primary',
                      )}
                      onClick={() => {
                        setMode('agents')
                        setQuery('')
                        setActive(0)
                      }}
                    >
                      <Bot className="size-3 shrink-0" aria-hidden="true" />
                      <span className="truncate">Custom agents</span>
                    </button>
                  )}
                </div>
                <div
                  role="group"
                  aria-label="Harnesses"
                  className="flex max-h-24 flex-wrap items-center gap-1 overflow-y-auto [scrollbar-gutter:auto]"
                >
                  {availableProviders.map((p) => {
                    const activeHarness =
                      mode === 'models' &&
                      !browsedAgent &&
                      p === activeProvider &&
                      !activeInstallationId
                    const directAntigravity = p === 'acp' && isAntigravityHarness(value)
                    const label = directAntigravity ? 'Antigravity' : providers[p].short
                    return (
                      <button
                        key={p}
                        type="button"
                        aria-label={`${label} models`}
                        aria-pressed={activeHarness}
                        title={`${label} · available on this computer`}
                        className={cn(
                          'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-[var(--radius-inner)] border px-2 text-xs transition-[background-color,border-color,color] duration-[var(--motion-instant)] focus-visible:outline-[length:var(--focus-ring-width)] focus-visible:outline-offset-1 focus-visible:outline-border-focus',
                          activeHarness
                            ? 'border-border-focus/40 bg-surface-selection font-medium text-ink-primary'
                            : 'border-transparent text-ink-secondary hover:border-border-hairline hover:bg-control-active/60 hover:text-ink-primary',
                        )}
                        onClick={() => {
                          setProvider(p)
                          setBrowsedAgentId(undefined)
                          setInstallationId(undefined)
                          setMode('models')
                          setActive(0)
                          setQuery('')
                          userNavigated.current = false
                        }}
                      >
                        <HarnessIcon
                          provider={directAntigravity ? 'antigravity' : p}
                          className="size-3.5 shrink-0"
                        />
                        <span className="truncate">{label}</span>
                      </button>
                    )
                  })}
                  {namedAcpAgents.map((agent) => {
                    const activeHarness = mode === 'models' && browsedAgent?.id === agent.id
                    return (
                      <button
                        key={`agent:${agent.id}`}
                        type="button"
                        aria-label={`${agent.name} models`}
                        aria-pressed={activeHarness}
                        disabled={disabled || choosing}
                        title={agent.name}
                        className={cn(
                          'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-[var(--radius-inner)] border px-2 text-xs transition-[background-color,border-color,color] duration-[var(--motion-instant)] focus-visible:outline-[length:var(--focus-ring-width)] focus-visible:outline-offset-1 focus-visible:outline-border-focus disabled:pointer-events-none disabled:opacity-40',
                          activeHarness
                            ? 'border-border-focus/40 bg-surface-selection font-medium text-ink-primary'
                            : 'border-transparent text-ink-secondary hover:border-border-hairline hover:bg-control-active/60 hover:text-ink-primary',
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
                        <HarnessIcon
                          provider={agent.provider}
                          harness={agent}
                          className="size-3.5 shrink-0"
                        />
                        <span className="max-w-36 truncate">{agent.name}</span>
                      </button>
                    )
                  })}
                  {availableInstallations.map((installation) => {
                    const activeHarness =
                      mode === 'models' &&
                      !browsedAgent &&
                      activeProvider === 'acp' &&
                      activeInstallationId === installation.id
                    const antigravity = isAntigravityAcp(installation.id, '', [])
                    const label = antigravity ? 'Antigravity' : installation.name
                    return (
                      <button
                        key={installation.id}
                        type="button"
                        aria-label={`${label} models`}
                        aria-pressed={activeHarness}
                        title={label}
                        className={cn(
                          'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-[var(--radius-inner)] border px-2 text-xs transition-[background-color,border-color,color] duration-[var(--motion-instant)] focus-visible:outline-[length:var(--focus-ring-width)] focus-visible:outline-offset-1 focus-visible:outline-border-focus',
                          activeHarness
                            ? 'border-border-focus/40 bg-surface-selection font-medium text-ink-primary'
                            : 'border-transparent text-ink-secondary hover:border-border-hairline hover:bg-control-active/60 hover:text-ink-primary',
                        )}
                        onClick={() => {
                          setProvider('acp')
                          setBrowsedAgentId(undefined)
                          setInstallationId(installation.id)
                          setMode('models')
                          setActive(0)
                          setQuery('')
                          userNavigated.current = false
                        }}
                      >
                        <HarnessIcon
                          provider={antigravity ? 'antigravity' : 'acp'}
                          className="size-3.5 shrink-0"
                        />
                        <span className="max-w-36 truncate">{label}</span>
                      </button>
                    )
                  })}
                </div>
                {onSelectMode && (
                  <div
                    role="group"
                    aria-label="Automatic model selection"
                    className="flex flex-wrap items-center gap-1"
                  >
                    {(
                      [
                        'inherit',
                        ...(automaticModesEnabled ? (['auto', 'smart'] as const) : []),
                      ] as const
                    ).map((selection) => {
                      const Icon = modelModeIcons[selection]
                      const label = { inherit: 'Inherit', auto: 'Tune', smart: 'Maestro' }[
                        selection
                      ]
                      const activeSelection = modelSelection === selection
                      return (
                        <button
                          key={selection}
                          aria-label={label}
                          title={`${label}: ${MODEL_SELECTION_DESCRIPTIONS[selection]}`}
                          disabled={disabled || choosing}
                          type="button"
                          className={cn(
                            'inline-flex h-6 shrink-0 items-center gap-1.5 rounded-[var(--radius-inner)] border px-2 text-xs transition-[background-color,border-color,color] duration-[var(--motion-instant)] focus-visible:outline-[length:var(--focus-ring-width)] focus-visible:outline-offset-1 focus-visible:outline-border-focus disabled:pointer-events-none disabled:opacity-40',
                            activeSelection
                              ? 'border-border-focus/40 bg-surface-selection font-medium text-ink-primary'
                              : 'border-transparent text-ink-secondary hover:border-border-hairline hover:bg-control-active/60 hover:text-ink-primary',
                          )}
                          aria-pressed={activeSelection}
                          onClick={async () => {
                            await onSelectMode(selection)
                          }}
                        >
                          <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                          <span className="truncate">{label}</span>
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
              <div className="flex min-w-0 flex-1 flex-col py-2">
                {selectedAgent &&
                  harnessAvailable &&
                  mode !== 'agents' &&
                  activeProvider === selectedAgent.provider && (
                    <div className="mb-1.5 flex shrink-0 items-center justify-between gap-2 rounded-[var(--radius-inner)] border border-border-hairline bg-surface-inset/75 px-2.5 py-1 text-xs">
                      <span className="min-w-0 truncate text-ink-secondary">
                        For {selectedAgent.name}
                      </span>
                      <button
                        type="button"
                        className="inline-flex h-6 shrink-0 items-center rounded-[var(--radius-sm)] border border-border-default bg-surface-l3 px-2 text-xs font-medium text-ink-primary transition-colors duration-[var(--motion-instant)] hover:border-border-strong hover:bg-control-active/70 focus-visible:outline-[length:var(--focus-ring-width)] focus-visible:outline-offset-1 focus-visible:outline-border-focus disabled:pointer-events-none disabled:opacity-40"
                        disabled={disabled}
                        onClick={async () => {
                          await onUseHarness(selectedHarness)
                        }}
                      >
                        Use{' '}
                        {acpHarnessName(selectedHarness, installations) ??
                          providers[activeProvider].short}{' '}
                        directly
                      </button>
                    </div>
                  )}
                <div
                  id={listId}
                  role="listbox"
                  aria-label={mode === 'agents' ? 'Configurations' : 'Models'}
                  className="min-h-24 max-h-52 flex-1 space-y-0.5 overflow-y-auto overscroll-contain py-0.5 [scrollbar-gutter:auto]"
                >
                  {filtered.map((item, index) => {
                    const key = itemKey(item)
                    const favorite = favorites.includes(key)
                    const selected = isItemSelected(item)
                    return (
                      <div
                        key={key}
                        className={cn(
                          'group/model flex items-center rounded-[var(--radius-inner)] transition-colors duration-[var(--motion-instant)]',
                          selected
                            ? 'bg-surface-selection'
                            : index === active
                              ? 'bg-control-active/65'
                              : 'hover:bg-control-active/50',
                        )}
                      >
                        <button
                          type="button"
                          role="option"
                          aria-selected={selected}
                          id={`${listId}-${index}`}
                          data-value={item.id}
                          disabled={disabled || choosing || !!preferences[key]?.disabled}
                          className="min-w-0 flex-1 rounded-[var(--radius-inner)] px-2.5 py-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-45"
                          onMouseEnter={() => {
                            userNavigated.current = true
                            setActive(index)
                          }}
                          onClick={() => void choose(item)}
                        >
                          <span
                            className={cn(
                              'flex items-center gap-2 text-[length:var(--type-label-control-size)]',
                              selected ? 'font-medium text-ink-primary' : 'text-ink-primary/90',
                            )}
                          >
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
                            {selected && <Check className="size-3.5 shrink-0 text-ink-accent" />}
                          </span>
                          {item.agent &&
                            (() => {
                              const harnessText =
                                acpHarnessName(item.agent, installations) ??
                                providers[item.provider].short
                              const modelText =
                                modelDisplayName(item.agent.model) || 'Default model'
                              const redundantHarness =
                                !!builtInAgentDefinition(item.agent.id) ||
                                item.name.toLowerCase().includes(harnessText.toLowerCase())
                              return (
                                <span className="mt-0.5 block truncate text-[length:var(--type-caption-meta-size)] text-ink-secondary">
                                  {redundantHarness ? modelText : `${harnessText} · ${modelText}`}
                                </span>
                              )
                            })()}
                        </button>
                        {!item.agent && manageModels && (
                          <button
                            type="button"
                            aria-label={`${preferences[key]?.disabled ? 'Enable' : 'Disable'} ${item.name}`}
                            aria-pressed={!!preferences[key]?.disabled}
                            className="mr-1 rounded-[var(--radius-sm)] p-1 text-ink-secondary hover:bg-control-active/60 hover:text-ink-primary focus-visible:outline-[length:var(--focus-ring-width)] focus-visible:outline-border-focus"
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
                            'mr-1.5 rounded-[var(--radius-sm)] p-1 transition-colors duration-[var(--motion-instant)] hover:bg-control-active/60 focus-visible:outline-[length:var(--focus-ring-width)] focus-visible:outline-border-focus',
                            favorite
                              ? 'text-status-warning hover:text-status-warning'
                              : 'text-ink-tertiary opacity-0 hover:text-ink-primary group-hover/model:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100',
                          )}
                          onClick={() => void savePreference(key, { favorite: !favorite })}
                        >
                          <Star className={cn('size-3.5', favorite && 'fill-current')} />
                        </button>
                      </div>
                    )
                  })}
                  {!filtered.length && (
                    <p className="p-6 text-center text-xs text-ink-secondary">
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
                </div>
                {lockedProvider && (
                  <p className="sr-only">
                    This conversation uses {providers[lockedProvider].short}. Choose models or
                    custom agents using the same provider.
                  </p>
                )}
                {loading && mode === 'models' && (
                  <p role="status" className="px-2 py-1 text-xs text-ink-secondary">
                    Loading provider models…
                  </p>
                )}
                {availability.sandboxNotes.map((item) => (
                  <p
                    key={item.id}
                    role="note"
                    className={cn(
                      'px-2 py-1 text-xs',
                      item.supported ? 'text-ink-secondary' : 'text-status-danger',
                    )}
                  >
                    {uiText('Sandbox')} · {harnessNoteLabel(item.id, agents)}: {item.note}
                  </p>
                ))}
                {availability.error && (
                  <p role="alert" className="px-2 py-1 text-xs text-status-danger">
                    Could not check available providers: {availability.error}
                  </p>
                )}
                {((mode === 'models' && error) || storageError) && (
                  <p role="alert" className="px-2 py-1 text-xs text-status-danger">
                    {(mode === 'models' && error) || storageError}
                  </p>
                )}
                {(mode === 'models' || !modelsOnly) && (
                  <div className="mt-1.5 flex shrink-0 flex-wrap items-center justify-between gap-1 border-t border-border-hairline pt-1.5">
                    <div className="flex items-center gap-1">
                      {mode === 'models' && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 gap-1.5 px-2 text-xs text-ink-secondary hover:text-ink-primary"
                          title="Manage model visibility"
                          aria-label="Manage model visibility"
                          aria-pressed={manageModels}
                          onClick={() => setManageModels(!manageModels)}
                        >
                          <Eye className="size-3.5" />
                          Model visibility
                        </Button>
                      )}
                      {mode === 'models' && catalog?.models.some((model) => model.hidden) && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 gap-1 px-2 text-xs text-ink-secondary hover:text-ink-primary"
                          onClick={() => setLegacy(!legacy)}
                        >
                          Legacy models
                          <ChevronDown className={cn('size-3', legacy && 'rotate-180')} />
                        </Button>
                      )}
                    </div>
                    {!modelsOnly && (
                      <Button
                        type="button"
                        variant="ghost"
                        aria-label="Agent configuration"
                        title="Agent configuration"
                        disabled={disabled || choosing}
                        className="ml-auto h-7 gap-1.5 px-2 text-xs text-ink-secondary hover:text-ink-primary"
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
                className="flex shrink-0 flex-col border-t border-border-hairline"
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
              className="grid shrink-0 gap-2 border-t border-border-hairline bg-surface-inset/45 px-3 py-2.5"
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
