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
  type ModelCatalog,
  type TaskHarness,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import { useSelectedWorkspace } from './workspace-selector'
import { changeHarnessProvider } from './harness-permissions'
import { AgentAvatar } from './agent-avatar'
import { Button } from './components/ui/button'
import { Input } from './components/ui/input'
import * as Popover from './components/ui/popover'
import { moveFocusInGroup } from './lib/move-focus'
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
const modelModeNames = { inherit: 'Inherit', auto: 'Tune', smart: 'Maestro' }
type PickerItem = {
  id: string
  name: string
  description?: string
  provider: TaskHarness['provider']
  hidden?: boolean
  isDefault?: boolean
  /** The only choice for a harness that lists no models. */
  providerDefault?: boolean
  /** Set on search results from a harness that is not on screen. */
  source?: { harness: TaskHarness; catalog: ModelCatalog }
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

/** Detect when visible model labels share a long prefix whose distinguishing suffix could clip. */
export function hasCollidingModelNames(names: readonly string[], threshold = 18): boolean {
  const normalized = names.map((name) => name.trim()).filter((name) => name.length > threshold)
  for (let i = 0; i < normalized.length; i++) {
    for (let j = i + 1; j < normalized.length; j++) {
      const a = normalized[i]
      const b = normalized[j]
      if (a === b) continue
      let shared = 0
      const limit = Math.min(a.length, b.length)
      while (shared < limit && a[shared].toLowerCase() === b[shared].toLowerCase()) shared++
      if (shared >= threshold) return true
    }
  }
  return false
}

/** Combine model, provider, default marker, and selected effort into one accessible description. */
export function formatModelOptionDetails({
  provider,
  isDefault,
  selected,
  effort,
  fast,
}: {
  provider?: string
  isDefault?: boolean
  selected?: boolean
  effort?: string
  fast?: boolean
}): string {
  return [
    provider,
    isDefault ? 'Default' : '',
    selected && effort ? `Effort: ${effort}` : '',
    selected && fast ? 'Fast' : '',
  ]
    .filter(Boolean)
    .join(', ')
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
    offset: number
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
  const [searchedCatalogs, setSearchedCatalogs] = useApplicationState<
    Readonly<Record<string, ModelCatalog | null>>
  >({})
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
  const harnessFor = (provider: TaskHarness['provider'], installationId?: string): TaskHarness =>
    provider === 'acp' && installationId
      ? {
          ...changeHarnessProvider(value, 'acp'),
          acpInstallationId: installationId,
          model: '',
          reasoning: '',
          acpMode: undefined,
          acpConfig: undefined,
        }
      : changeHarnessProvider(value, provider)
  const selectedHarness =
    browsedAgent && browsedAgent.id !== selectedAgent?.id
      ? browsedAgent
      : activeProvider === value.provider &&
          (activeProvider !== 'acp' ||
            (activeInstallationId ?? '') === (value.acpInstallationId ?? ''))
        ? value
        : harnessFor(activeProvider, activeInstallationId)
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
  const triggerSummaryId = useId()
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
  const searching = !!query.trim()
  const listsNoModels =
    !!(catalog || error) &&
    !loading &&
    !catalogChoices.some((model) => isNamedModelId(model.id, activeProvider))
  const searchedHarnesses =
    open && searching && mode === 'models'
      ? [
          ...availableProviders
            .filter((p) => !(p === activeProvider && !activeInstallationId && !browsedAgent))
            .map((p) => ({ id: `harness:${p}`, harness: harnessFor(p), agent: undefined })),
          ...namedAcpAgents
            .filter((agent) => agent.id !== browsedAgent?.id)
            .map((agent) => ({ id: `agent:${agent.id}`, harness: agent as TaskHarness, agent })),
          ...availableInstallations
            .filter(({ id }) => browsedAgent || id !== activeInstallationId)
            .map(({ id }) => ({
              id: acpHarnessChoiceId(id),
              harness: harnessFor('acp', id),
              agent: undefined,
            })),
        ]
      : []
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
            ...(listsNoModels && !searching
              ? [
                  {
                    id: '',
                    name: 'Provider default',
                    provider: activeProvider,
                    installationId: selectedHarness.acpInstallationId,
                    sourceAgentId: browsedAgent?.id,
                    providerDefault: true,
                  },
                ]
              : []),
            ...catalogChoices.map((model) => ({
              ...model,
              provider: activeProvider,
              installationId: selectedHarness.acpInstallationId,
              sourceAgentId: browsedAgent?.id,
            })),
            ...searchedHarnesses.flatMap(({ id, harness, agent }) => {
              const found = searchedCatalogs[id]
              return found
                ? modelCatalogChoices(found.models).map((model) => ({
                    ...model,
                    provider: harness.provider,
                    installationId: harness.acpInstallationId,
                    sourceAgentId: agent?.id,
                    source: { harness, catalog: found },
                  }))
                : []
            }),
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
      (item.agent || item.providerDefault || isNamedModelId(item.id, item.provider)) &&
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
  const automatic = modelSelection === 'auto' || modelSelection === 'smart'
  const isItemSelected = (item: PickerItem) =>
    automatic
      ? false
      : item.agent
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
      !item.source &&
      item.provider === selectedHarness.provider &&
      item.installationId === selectedHarness.acpInstallationId
    const otherAgent = !!item.sourceAgentId && item.sourceAgentId !== selectedAgent?.id
    const base = item.source
      ? item.source.harness
      : usesBrowsedCatalog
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
      item.source?.catalog ??
        (usesBrowsedCatalog ? catalog : sameHarness ? selectedCatalog.catalog : undefined),
    )
    const saved = await (otherAgent ? onUseHarness(next) : onChange(next))
    // The rail and the settings below only follow the new harness once the search is gone.
    if (saved && item.source) setQuery('')
    if (saved && settings) {
      requestAnimationFrame(() =>
        settingsRef.current
          ?.querySelector<HTMLButtonElement>('button[tabindex="0"]:not(:disabled)')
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
  const show = (next: typeof mode) => {
    setMode(next)
    setQuery('')
    setActive(0)
  }
  const browseHarness = (provider: TaskHarness['provider'], installationId?: string) => {
    setProvider(provider)
    setBrowsedAgentId(undefined)
    setInstallationId(installationId)
    userNavigated.current = false
    show('models')
  }
  const customAgentInUse =
    selectedAgent && selectedAgent.provider !== 'acp' && !builtInAgentDefinition(selectedAgent.id)
  const harnessInUse = !modelSelection && !customAgentInUse
  const namedAcpAgentInUse = namedAcpAgents.some((agent) => agent.id === selectedAgent?.id)
  const railHarnesses: Array<RailItemProps & { key: string }> = [
    ...availableProviders.map((p) => {
      const antigravity = p === 'acp' && isAntigravityHarness(value)
      const label = antigravity ? 'Antigravity' : providers[p].short
      return {
        key: p,
        label,
        icon: (
          <HarnessIcon provider={antigravity ? 'antigravity' : p} className="size-4 shrink-0" />
        ),
        viewing:
          mode === 'models' && !browsedAgent && p === activeProvider && !activeInstallationId,
        inUse:
          harnessInUse && !namedAcpAgentInUse && p === value.provider && !value.acpInstallationId,
        onClick: () => browseHarness(p),
      }
    }),
    ...namedAcpAgents.map((agent) => ({
      key: `agent:${agent.id}`,
      label: agent.name,
      icon: <HarnessIcon provider={agent.provider} harness={agent} className="size-4 shrink-0" />,
      viewing: mode === 'models' && browsedAgent?.id === agent.id,
      inUse: harnessInUse && selectedAgent?.id === agent.id,
      disabled: disabled || choosing,
      onClick: async () => {
        await choose({ id: agent.id, name: agent.name, provider: agent.provider, agent })
        setBrowsedAgentId(agent.id)
        setProvider('acp')
        setInstallationId(agent.acpInstallationId)
        show('models')
      },
    })),
    ...availableInstallations.map((installation) => {
      const antigravity = isAntigravityAcp(installation.id, '', [])
      return {
        key: installation.id,
        label: antigravity ? 'Antigravity' : installation.name,
        icon: (
          <HarnessIcon provider={antigravity ? 'antigravity' : 'acp'} className="size-4 shrink-0" />
        ),
        viewing:
          mode === 'models' &&
          !browsedAgent &&
          activeProvider === 'acp' &&
          activeInstallationId === installation.id,
        inUse:
          harnessInUse &&
          !namedAcpAgentInUse &&
          value.provider === 'acp' &&
          value.acpInstallationId === installation.id,
        onClick: () => browseHarness('acp', installation.id),
      }
    }),
  ]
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
  /** The rail names the harness of every other row. */
  const showsHarness = (item: PickerItem) => !item.agent && (searching || mode === 'favorites')
  const itemHarnessName = (item: PickerItem) =>
    agents.find((agent) => agent.id === item.sourceAgentId)?.name ??
    installations.find((installation) => installation.id === item.installationId)?.name ??
    providers[item.provider].short
  const itemNote = (item: PickerItem) => {
    if (!item.agent) return showsHarness(item) ? itemHarnessName(item) : ''
    const harness = acpHarnessName(item.agent, installations) ?? providers[item.provider].short
    const model = modelDisplayName(item.agent.model) || 'Default model'
    const nameSaysHarness =
      !!builtInAgentDefinition(item.agent.id) ||
      item.name.toLowerCase().includes(harness.toLowerCase())
    return nameSaysHarness ? model : `${harness} · ${model}`
  }
  const browsedHarnessName =
    acpHarnessName(browsedAgent ?? selectedHarness, installations) ??
    providers[activeProvider].short
  const listHeading =
    mode === 'agents'
      ? uiText('Custom agents')
      : mode === 'favorites'
        ? uiText('Favorites')
        : searching
          ? uiText('Models')
          : (browsedAgent?.name ?? browsedHarnessName)
  const showTriggerPrefix = !!resolvedModelName && !!customAgentName
  const effortText = effortLabel ? reasoningShortLabel(effortLabel) : ''
  const triggerTitle = modelSelection
    ? [modelModeNames[modelSelection], settings ? effortText : ''].filter(Boolean).join(' · ')
    : [titlePrefix, resolvedModelName, settings ? effortText : ''].filter(Boolean).join(' · ')
  const triggerSummary = [
    modelSelection ? modelModeNames[modelSelection] : triggerPrimary,
    modelSelection ? '' : titlePrefix,
    settings && effortText ? `Effort: ${effortText}` : '',
    settings && fast ? 'Fast' : '',
  ]
    .filter(Boolean)
    .join(', ')
  const stackOptionMetadata = hasCollidingModelNames(filtered.map((item) => item.name))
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
              ? {
                  offset: Math.min(
                    0,
                    bounds.right -
                      12 -
                      Math.min(640, bounds.width - 24) -
                      (triggerRef.current?.getBoundingClientRect().left ?? bounds.left),
                  ),
                  width: bounds.width,
                }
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
          aria-label={uiText('Choose agent and model')}
          aria-describedby={triggerSummary ? triggerSummaryId : undefined}
          data-model-picker-trigger=""
          ref={triggerRef}
          onPointerEnter={() => {
            if (!disabled && !open && !hoverWarm) setHoverWarm(true)
          }}
          onPointerLeave={() => {
            if (!open && hoverWarm) setHoverWarm(false)
          }}
          title={triggerTitle || undefined}
          className="h-7 min-w-0 shrink gap-1.5 rounded-full border border-transparent bg-transparent px-2 text-xs font-normal text-ink-primary transition-colors hover:bg-control-hover"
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
              modelModeNames[modelSelection]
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
          {triggerSummary && (
            <span id={triggerSummaryId} className="sr-only">
              {triggerSummary}
            </span>
          )}
        </Button>
      </Popover.Trigger>
      <Popover.Content
        side="top"
        align="start"
        sideOffset={8}
        collisionPadding={12}
        alignOffset={boundary?.offset ?? 0}
        style={{ maxWidth: boundary ? boundary.width - 24 : undefined }}
        initialFocus={() => searchRef.current}
        className="studio-menu-surface @container z-[var(--z-popover)] flex max-h-[min(42rem,var(--available-height))] w-[min(40rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-[var(--radius-overlay)] border border-border-default bg-[var(--studio-floating-fill)] text-ink-primary shadow-[var(--skin-shadow-elevation-4)]"
        data-model-picker=""
        aria-label={uiText('Choose agent and model')}
      >
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain [scrollbar-gutter:auto]">
          <div className="flex shrink-0 items-center gap-1 border-b border-border-hairline p-2">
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
                  filtered.length ? `${listId}-${Math.min(active, filtered.length - 1)}` : undefined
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
                      'button[tabindex="0"]:not(:disabled)',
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
            {mode === 'models' && (
              <PickerAction
                label="Manage model visibility"
                pressed={manageModels}
                onClick={() => setManageModels(!manageModels)}
              >
                <Eye className="size-3.5" />
              </PickerAction>
            )}
            <PickerAction
              label="Refresh providers and models"
              disabled={availability.loading || loading}
              onClick={() => {
                availability.refresh()
                refreshCatalog()
              }}
            >
              <RefreshCw
                className={cn('size-3.5', (availability.loading || loading) && 'animate-spin')}
              />
            </PickerAction>
            <PickerAction label="Close model picker" onClick={() => setOpen(false)}>
              <X className="size-3.5" />
            </PickerAction>
          </div>
          <div
            className={cn(
              'grid min-h-0 shrink grid-cols-[2.75rem_minmax(0,1fr)] grid-rows-[minmax(10rem,19rem)_auto]',
              settings &&
                '@lg:grid-cols-[2.75rem_minmax(0,1fr)_12.5rem] @lg:grid-rows-[minmax(10rem,21rem)]',
            )}
          >
            <div
              role="group"
              aria-label={uiText('Model selection')}
              className="flex min-h-0 flex-col items-center gap-0.5 overflow-y-auto overscroll-contain border-r border-border-hairline bg-surface-inset/45 py-1.5 [scrollbar-width:none]"
              onKeyDown={moveFocusInGroup}
            >
              <RailItem
                label={uiText('Favorites')}
                name={uiText('Favorite models')}
                icon={<Star className="size-4 shrink-0" aria-hidden="true" />}
                viewing={mode === 'favorites'}
                onClick={() => show('favorites')}
              />
              <RailDivider />
              <div role="group" aria-label={uiText('Harnesses')} className="grid gap-0.5">
                {railHarnesses.map(({ key, ...item }) => (
                  <RailItem key={key} {...item} name={`${item.label} models`} />
                ))}
              </div>
              {!modelsOnly && (
                <RailItem
                  label={uiText('Custom agents')}
                  name="Custom configurations"
                  icon={<Bot className="size-4 shrink-0" aria-hidden="true" />}
                  viewing={mode === 'agents'}
                  inUse={!modelSelection && !!customAgentInUse}
                  onClick={() => show('agents')}
                />
              )}
              {onSelectMode && (
                <>
                  <RailDivider />
                  <div role="group" aria-label="Automatic model selection" className="grid gap-0.5">
                    {(
                      [
                        'inherit',
                        ...(automaticModesEnabled ? (['auto', 'smart'] as const) : []),
                      ] as const
                    ).map((selection) => {
                      const Icon = modelModeIcons[selection]
                      const label = modelModeNames[selection]
                      return (
                        <RailItem
                          key={selection}
                          label={label}
                          title={`${label}: ${MODEL_SELECTION_DESCRIPTIONS[selection]}`}
                          icon={<Icon className="size-4 shrink-0" aria-hidden="true" />}
                          viewing={modelSelection === selection}
                          inUse={modelSelection === selection}
                          disabled={disabled || choosing}
                          onClick={() => onSelectMode(selection)}
                        />
                      )
                    })}
                  </div>
                </>
              )}
              {!modelsOnly && (
                <div className="mt-auto pt-1.5">
                  <RailItem
                    label="Agent settings"
                    name={uiText('Agent configuration')}
                    icon={<Settings2 className="size-4 shrink-0" aria-hidden="true" />}
                    disabled={disabled || choosing}
                    onClick={() => {
                      setOpen(false)
                      onConfigure()
                    }}
                  />
                </div>
              )}
            </div>
            <div className="flex min-h-0 min-w-0 flex-col p-1.5">
              {modelSelection && (
                <p className="shrink-0 px-2.5 pb-1.5 pt-1 text-xs leading-snug text-ink-secondary">
                  {uiText(MODEL_SELECTION_DESCRIPTIONS[modelSelection])}
                </p>
              )}
              <div className="flex h-7 shrink-0 items-center justify-between gap-2 px-2.5 text-xs font-medium text-ink-secondary">
                <span className="min-w-0 truncate">{listHeading}</span>
                {selectedAgent &&
                  harnessAvailable &&
                  mode !== 'agents' &&
                  activeProvider === selectedAgent.provider && (
                    <button
                      type="button"
                      title={`Stop using ${selectedAgent.name} for this thread`}
                      className="-mr-1.5 inline-flex h-6 min-w-0 shrink-0 items-center rounded-[var(--radius-sm)] px-1.5 text-xs font-medium text-ink-accent transition-colors duration-[var(--motion-instant)] hover:bg-control-active/60 focus-visible:outline-[length:var(--focus-ring-width)] focus-visible:-outline-offset-1 focus-visible:outline-border-focus disabled:pointer-events-none disabled:opacity-40"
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
                  )}
              </div>
              <div
                id={listId}
                role="listbox"
                aria-label={mode === 'agents' ? 'Configurations' : uiText('Models')}
                className="min-h-0 flex-1 space-y-0.5 overflow-y-auto overscroll-contain [scrollbar-gutter:auto]"
              >
                {filtered.map((item, index) => {
                  const key = itemKey(item)
                  const favorite = favorites.includes(key)
                  const selected = isItemSelected(item)
                  const note = itemNote(item)
                  const providerLabel = item.agent ? note : note || itemHarnessName(item)
                  const detailId = `${listId}-${index}-detail`
                  const accessibleDetails = formatModelOptionDetails({
                    provider: providerLabel,
                    isDefault: item.isDefault,
                    selected,
                    effort: settings ? effortText : '',
                    fast: settings ? fast : false,
                  })
                  const showStackedMeta = stackOptionMetadata || item.name.length > 26
                  const showSecondLine =
                    !!note || item.isDefault || (selected && !!settings && !!(effortText || fast))
                  return (
                    <div
                      key={`${item.sourceAgentId ?? ''}:${key}`}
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
                        aria-label={item.agent ? undefined : item.name}
                        aria-describedby={accessibleDetails ? detailId : undefined}
                        title={(!item.agent && item.description) || item.name}
                        disabled={disabled || choosing || !!preferences[key]?.disabled}
                        className={cn(
                          'flex min-h-8 min-w-0 flex-1 items-center gap-2 rounded-[var(--radius-inner)] px-2.5 py-1.5 text-left text-[length:var(--type-label-control-size)] outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-45',
                          selected ? 'font-medium text-ink-primary' : 'text-ink-primary/90',
                        )}
                        onMouseEnter={() => {
                          userNavigated.current = true
                          setActive(index)
                        }}
                        onClick={() => void choose(item)}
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
                        {showsHarness(item) && (
                          <HarnessIcon
                            provider={item.provider}
                            harness={item.source?.harness}
                            className="size-3.5 shrink-0"
                          />
                        )}
                        <span
                          className={cn(
                            'flex min-w-0 flex-1 flex-col gap-0.5',
                            !showStackedMeta && '@md:flex-row @md:items-center @md:gap-2',
                          )}
                        >
                          <span
                            data-model-option-name=""
                            className={cn(
                              'min-w-0 leading-snug',
                              showStackedMeta
                                ? 'whitespace-normal break-words'
                                : 'whitespace-normal break-words @md:truncate',
                            )}
                          >
                            {item.name}
                          </span>
                          {showSecondLine && (
                            <span
                              data-model-option-meta=""
                              className={cn(
                                'flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs font-normal text-ink-secondary',
                                !showStackedMeta &&
                                  '@md:ml-auto @md:max-w-[55%] @md:shrink-0 @md:flex-nowrap @md:pl-2',
                              )}
                            >
                              {item.isDefault && (
                                <span className="shrink-0 text-ink-tertiary">
                                  {uiText('Default')}
                                </span>
                              )}
                              {note && <span className="min-w-0 truncate">{note}</span>}
                              {selected && settings && (fast || effortText) && (
                                <span className="shrink-0 text-ink-tertiary">
                                  {[effortText, fast ? 'Fast' : ''].filter(Boolean).join(' · ')}
                                </span>
                              )}
                            </span>
                          )}
                        </span>
                        {accessibleDetails && (
                          <span id={detailId} className="sr-only">
                            {accessibleDetails}
                          </span>
                        )}
                        {selected && (
                          <Check className="ml-auto size-3.5 shrink-0 text-ink-accent" />
                        )}
                      </button>
                      {!item.agent && !item.providerDefault && manageModels && (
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
                      {!item.providerDefault && (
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
                      )}
                    </div>
                  )
                })}
                {mode === 'models' &&
                  !searching &&
                  catalog?.models.some((model) => model.hidden) && (
                    <button
                      type="button"
                      aria-expanded={legacy}
                      className="flex h-8 w-full items-center gap-1.5 rounded-[var(--radius-inner)] px-2.5 text-xs text-ink-secondary hover:bg-control-active/50 hover:text-ink-primary focus-visible:outline-[length:var(--focus-ring-width)] focus-visible:-outline-offset-1 focus-visible:outline-border-focus"
                      onClick={() => setLegacy(!legacy)}
                    >
                      {uiText('Legacy models')}
                      <ChevronDown className={cn('size-3', legacy && 'rotate-180')} />
                    </button>
                  )}
                {!filtered.length &&
                  (() => {
                    const isFirstLoad = availability.loading || (mode === 'models' && loading)
                    const activeError = availability.error
                      ? `Could not check available providers: ${availability.error}`
                      : mode === 'models' && error
                        ? error
                        : ''
                    if (isFirstLoad) {
                      return (
                        <p role="status" className="p-6 text-center text-xs text-ink-secondary">
                          {availability.loading
                            ? uiText('Checking available providers…')
                            : uiText('Loading provider models…')}
                        </p>
                      )
                    }
                    if (activeError) {
                      return (
                        <div
                          role="alert"
                          className="flex flex-col items-center gap-2 p-6 text-center text-xs text-status-danger"
                        >
                          <p>{activeError}</p>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 gap-1.5 text-xs"
                            onClick={() => {
                              if (availability.error) availability.refresh()
                              if (mode === 'models' && error) refreshCatalog()
                            }}
                          >
                            <RefreshCw className="size-3" aria-hidden="true" />
                            {uiText('Retry')}
                          </Button>
                        </div>
                      )
                    }
                    return (
                      <div className="flex flex-col items-center gap-2 p-6 text-center text-xs text-ink-secondary">
                        <p>
                          {!availability.available.size
                            ? 'No providers ready on this computer. Install and sign in to a provider, then refresh.'
                            : mode === 'agents'
                              ? agents.length
                                ? 'No matching configurations.'
                                : 'Create configurations in Settings → Agents.'
                              : mode === 'favorites'
                                ? 'Star models to keep them here.'
                                : 'No models found.'}
                        </p>
                        {!availability.available.size && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 gap-1.5 text-xs"
                            onClick={() => availability.refresh()}
                          >
                            <RefreshCw className="size-3" aria-hidden="true" />
                            {uiText('Refresh')}
                          </Button>
                        )}
                      </div>
                    )
                  })()}
              </div>
              {lockedProvider && (
                <p className="sr-only">
                  This conversation uses {providers[lockedProvider].short}. Choose models or custom
                  agents using the same provider.
                </p>
              )}
              {filtered.length > 0 && loading && mode === 'models' && (
                <p role="status" className="px-2 py-1 text-xs text-ink-secondary">
                  {uiText('Loading provider models…')}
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
              {filtered.length > 0 && availability.error && (
                <div
                  role="alert"
                  className="flex items-center justify-between gap-2 px-2 py-1 text-xs text-status-danger"
                >
                  <span className="min-w-0 truncate">
                    Could not check available providers: {availability.error}
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-6 shrink-0 px-1.5 text-xs"
                    onClick={() => availability.refresh()}
                  >
                    {uiText('Retry')}
                  </Button>
                </div>
              )}
              {((filtered.length > 0 && mode === 'models' && error) || storageError) && (
                <div
                  role="alert"
                  className="flex items-center justify-between gap-2 px-2 py-1 text-xs text-status-danger"
                >
                  <span className="min-w-0 truncate">
                    {(filtered.length > 0 && mode === 'models' && error) || storageError}
                  </span>
                  {filtered.length > 0 && mode === 'models' && error && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-6 shrink-0 px-1.5 text-xs"
                      onClick={() => refreshCatalog()}
                    >
                      {uiText('Retry')}
                    </Button>
                  )}
                </div>
              )}
            </div>
            {settings && (
              <div
                ref={settingsRef}
                data-model-picker-effort=""
                className="col-span-full flex min-h-0 flex-col border-t border-border-hairline @lg:col-span-1 @lg:overflow-y-auto @lg:overscroll-contain @lg:border-l @lg:border-t-0"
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
          {searchedHarnesses.map(({ id, harness }) => (
            <SearchedCatalog key={id} id={id} harness={harness} onCatalog={setSearchedCatalogs} />
          ))}
        </div>
        {footer && (
          <div
            className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-border-hairline bg-surface-inset/45 px-3 py-1.5 empty:hidden"
            role="group"
            aria-label="Speed and access"
          >
            {footer}
          </div>
        )}
      </Popover.Content>
    </Popover.Root>
  )
}

type RailItemProps = {
  label: string
  /** What the button does, when its label alone does not say it. */
  name?: string
  title?: string
  icon: ReactNode
  viewing?: boolean
  inUse?: boolean
  disabled?: boolean
  onClick: () => void
}
/** The background marks what the list shows, and the dot marks what the thread uses. */
function RailItem({
  label,
  name = label,
  title = label,
  icon,
  viewing,
  inUse,
  disabled,
  onClick,
}: RailItemProps) {
  return (
    <button
      type="button"
      aria-label={name}
      aria-pressed={viewing}
      aria-current={inUse || undefined}
      title={title}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'relative inline-flex size-8 shrink-0 items-center justify-center rounded-[var(--radius-inner)] transition-[background-color,color] duration-[var(--motion-instant)] focus-visible:outline-[length:var(--focus-ring-width)] focus-visible:-outline-offset-1 focus-visible:outline-border-focus disabled:pointer-events-none disabled:opacity-40',
        viewing
          ? 'bg-surface-selection text-ink-primary'
          : 'text-ink-secondary hover:bg-control-active/60 hover:text-ink-primary',
      )}
    >
      {icon}
      {inUse && (
        <span
          className="absolute right-0.5 top-0.5 size-1.5 rounded-full bg-current text-ink-accent"
          aria-hidden="true"
        />
      )}
    </button>
  )
}

function RailDivider() {
  return <div className="my-1 w-5 shrink-0 border-t border-border-hairline" aria-hidden="true" />
}

function PickerAction({
  label,
  pressed,
  disabled,
  onClick,
  children,
}: {
  label: string
  pressed?: boolean
  disabled?: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <Button
      type="button"
      size="icon"
      variant="ghost"
      className={cn(
        'size-8 shrink-0 text-ink-secondary hover:text-ink-primary',
        pressed && 'bg-surface-selection text-ink-primary',
      )}
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </Button>
  )
}

/** Loads one more harness while someone searches, so its models show up in the results. */
function SearchedCatalog({
  id,
  harness,
  onCatalog,
}: {
  id: string
  harness: TaskHarness
  onCatalog: (
    update: (
      catalogs: Readonly<Record<string, ModelCatalog | null>>,
    ) => Readonly<Record<string, ModelCatalog | null>>,
  ) => void
}) {
  const { catalog } = useHarnessCatalog(harness, true)
  useEffect(() => onCatalog((catalogs) => ({ ...catalogs, [id]: catalog })), [id, catalog])
  return null
}
