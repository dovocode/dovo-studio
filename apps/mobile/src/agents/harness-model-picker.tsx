import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useRef, useState, type ReactNode } from 'react'
import { View } from 'react-native'
import {
  changeModelSettings,
  harnessShortName,
  isNamedModelId,
  modelReasoningLevels,
  modelServiceTiers,
  selectedCatalogModel,
  serviceTierValue,
  type Agent,
  type Task,
} from '@dovo/protocol'
import { designTokens } from '@dovo/design'
import * as runtimeProvider from '../runtime/connection/provider'
import type { Runtime } from '../runtime/connection/context'
import { useSelectedRuntime } from '../runtime/connection/selector'
import { useTheme } from '../ui/theme'
import { Text } from '../ui/content/text'
import { SearchField } from '../ui/controls/field'
import { Choice } from '../ui/controls/choice'
import { Action } from '../ui/controls/action'
import { Icon } from '../ui/controls/icon'
import { IconButton } from '../ui/controls/icon-button'
import { Switch } from '../ui/controls/switch'
import { HarnessIcon } from './harness-icon'
import { HarnessRail, type HarnessRailItem } from './harness-rail'
import { ModelOptions, ReasoningChoice } from './model-options'
import {
  ModelListHeading,
  ModelRow,
  ProviderModels,
  type HarnessChoice,
  type ProviderResults,
  type ProviderStatus,
} from './provider-models'
import { useModelCatalog } from './use-model-catalog'
import { useModelPreferences } from './use-model-preferences'
import { selectedTaskHarness } from '../tasks/creation/harness-choices'

type PickerProps = {
  task: Task
  agents: Agent[]
  choices: HarnessChoice[]
  selection: string
  agent: Agent
  disabled: boolean
  modelsOnly?: boolean
  /** More option rows for the model in use. */
  options?: ReactNode
  onChange: (selection: string, agent: Agent) => void
}
const favorites = 'favorites'
const savedAgents = 'agents'

const selectPickerProfile = (runtime: Runtime) => runtime.profile
const selectPickerRuntime = (runtime: Runtime) => ({
  acpInstallations: runtime.snapshot?.acpInstallations,
  connected: runtime.connected,
  profile: runtime.profile,
})

/** Harness, then its models, then how the model runs. Browsing never changes the thread. */
export function HarnessModelPicker(props: PickerProps) {
  const profile = useSelectedRuntime(runtimeProvider, selectPickerProfile)
  return (
    <ComputerModelPicker
      key={`${profile?.id ?? ''}\n${profile?.connection.address ?? ''}`}
      {...props}
    />
  )
}
function ComputerModelPicker({
  task,
  agents,
  choices,
  selection,
  agent,
  disabled,
  modelsOnly = false,
  options,
  onChange,
}: PickerProps) {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()
  const { acpInstallations, connected, profile } = useSelectedRuntime(
    runtimeProvider,
    selectPickerRuntime,
  )
  const preferences = useModelPreferences()
  const { catalog, modelName } = useModelCatalog(agent)
  const [browsed, setBrowsed] = useState<string>()
  const [query, setQuery] = useState('')
  const [catalogExpanded, setCatalogExpanded] = useState(false)
  const [manageHidden, setManageHidden] = useState(false)
  const [showLegacy, setShowLegacy] = useState(false)
  const results = useRef(new Map<string, ProviderResults>())
  const [statuses, setStatuses] = useState<Readonly<Record<string, ProviderStatus>>>({})

  const agentFor = (id: string) =>
    id === selection ? agent : selectedTaskHarness(task, agents, id, acpInstallations)
  const harnesses = choices
    .filter(
      (choice) =>
        !choice.id.startsWith('agent:') || choice.provider === 'acp' || choice.id === selection,
    )
    .flatMap((choice) => {
      const candidate = agentFor(choice.id)
      return candidate
        ? [{ choice, candidate, hasFavorites: preferences.favoriteIds(candidate).length > 0 }]
        : []
    })
  const inRail = (choice: HarnessChoice) =>
    harnesses.some((harness) => harness.choice.id === choice.id)
  const saved = modelsOnly ? [] : choices.filter((choice) => choice.id.startsWith('agent:'))
  const rail: HarnessRailItem[] = [
    ...(harnesses.length > 1 && harnesses.some((harness) => harness.hasFavorites)
      ? [
          {
            id: favorites,
            label: uiText('Favorites'),
            icon: <Icon name="star" size={22} filled color={colors.accent} />,
          },
        ]
      : []),
    ...harnesses.map(({ choice }) => ({
      id: choice.id,
      label: choice.name,
      icon: <HarnessIcon provider={choice.iconProvider ?? choice.provider} size={22} />,
    })),
    ...(saved.some((choice) => !inRail(choice))
      ? [
          {
            id: savedAgents,
            label: uiText('Saved agents'),
            icon: <Icon name="bot" size={22} color={colors.muted} />,
          },
        ]
      : []),
  ]
  const view = rail.find((item) => item.id === browsed)?.id ?? selection
  const search = query.trim()
  const searching = !!search
  const shownHarnesses = harnesses
    .filter(
      ({ choice, hasFavorites }) =>
        searching || (view === favorites ? hasFavorites : choice.id === view),
    )
    .sort((a, b) => Number(b.choice.id === selection) - Number(a.choice.id === selection))
  const shownAgents = saved.filter((choice) =>
    searching
      ? choice.name.toLowerCase().includes(search.toLowerCase()) && !inRail(choice)
      : view === savedAgents,
  )
  const found = Object.values(statuses).reduce((total, { count }) => total + count, 0)
  const loading = Object.values(statuses).some((status) => status.loading)
  const nothingFound = searching && !loading && !found && !shownAgents.length
  // A typed or custom ID belongs to the harness on screen, or to the one in use.
  const customHarness =
    harnesses.find(({ choice }) => choice.id === view) ??
    harnesses.find(({ choice }) => choice.id === selection)
  const usableId =
    nothingFound &&
    !!customHarness &&
    !/\s/.test(search) &&
    isNamedModelId(search, customHarness.candidate.provider)

  const choose = (id: string, next: Agent) => {
    if (disabled) return
    // Stay on the chosen harness, where its reasoning and access settings appear.
    setBrowsed(id)
    setQuery('')
    onChange(id, next)
  }
  const chooseAgent = (id: string) => {
    const next = agentFor(id)
    if (next) choose(id, next)
  }
  const chooseCustom = (model: string) => {
    if (!customHarness) return
    const { choice, candidate } = customHarness
    choose(
      choice.id,
      changeModelSettings(candidate, { model }, results.current.get(choice.id)?.catalog),
    )
  }
  const submitSearch = () => {
    if (!searching) return
    const matches = [
      ...shownAgents.map((choice) => () => chooseAgent(choice.id)),
      ...[...results.current.values()].flatMap((entry) => entry.matches),
    ]
    if (matches.length === 1) matches[0]?.()
    else if (!matches.length && usableId) chooseCustom(search)
  }

  const efforts = modelReasoningLevels(catalog, agent.model)
  const levels =
    agent.reasoning && !efforts.some((effort) => effort.id === agent.reasoning)
      ? [...efforts, { id: agent.reasoning, name: agent.reasoning }]
      : efforts
  const tiers =
    modelsOnly || agent.provider !== 'codex'
      ? []
      : modelServiceTiers(catalog, agent.model, agent.serviceTier)
  return (
    <View
      accessibilityLabel={uiText('Selected on {value0}: {value1}, {value2}', {
        value0: profile?.name || 'this computer',
        value1:
          choices.find((choice) => choice.id === selection)?.name ??
          harnessShortName(agent, acpInstallations),
        value2: agent.model ? modelName : 'Provider default',
      })}
      style={{ gap: 14 }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <SearchField
            label={uiText('Search harnesses and models')}
            placeholder={uiText('Find a model')}
            value={query}
            onChangeText={setQuery}
            onSubmitEditing={submitSearch}
          />
        </View>
        <IconButton
          icon="tune"
          label={catalogExpanded ? uiText('Hide catalog settings') : uiText('Catalog settings')}
          selected={catalogExpanded}
          onPress={() => setCatalogExpanded(!catalogExpanded)}
        />
      </View>
      {catalogExpanded && (
        <CatalogSettings
          manageHidden={manageHidden}
          onManageHidden={setManageHidden}
          showLegacy={showLegacy}
          onShowLegacy={setShowLegacy}
          customName={customHarness?.choice.name}
          customModel={customHarness?.candidate.model ?? ''}
          disabled={disabled}
          connected={connected}
          onCustom={chooseCustom}
          onRefresh={() => {
            for (const entry of results.current.values()) entry.refresh()
          }}
        />
      )}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {rail.length > 1 && (
          <HarnessRail
            items={rail}
            browsed={searching ? undefined : view}
            inUse={selection}
            onBrowse={(id) => {
              setBrowsed(id)
              setQuery('')
            }}
          />
        )}
        <View
          accessibilityLabel={uiText('Available models')}
          style={{ flex: 1, minWidth: 0, gap: 10 }}
        >
          {!!shownAgents.length && (
            <View style={{ gap: 2 }}>
              <ModelListHeading
                label={uiText('Saved agents')}
                icon={<Icon name="bot" size={15} color={colors.muted} />}
              />
              {shownAgents.map((choice) => (
                <ModelRow
                  key={choice.id}
                  name={choice.name}
                  label={choice.name}
                  icon={<HarnessIcon provider={choice.iconProvider ?? choice.provider} size={18} />}
                  selected={selection === choice.id}
                  disabled={disabled}
                  onChoose={() => chooseAgent(choice.id)}
                />
              ))}
            </View>
          )}
          {shownHarnesses.map(({ choice, candidate }) => (
            <ProviderModels
              key={choice.id}
              choice={choice}
              candidate={candidate}
              selected={choice.id === selection}
              heading={rail.length > 1}
              query={query}
              favoritesOnly={!searching && view === favorites}
              preferences={preferences}
              disabled={disabled}
              manageHidden={manageHidden}
              showLegacy={showLegacy}
              onChoose={(next) => choose(choice.id, next)}
              onResults={(id, entry) => {
                if (entry) results.current.set(id, entry)
                else results.current.delete(id)
              }}
              onStatus={(id, status) =>
                setStatuses((current) => {
                  if (status) return { ...current, [id]: status }
                  const { [id]: _removed, ...rest } = current
                  return rest
                })
              }
            />
          ))}
          {usableId ? (
            <Action
              secondary
              label={uiText('Use custom model {value0}', { value0: search })}
              disabled={disabled}
              onPress={() => chooseCustom(search)}
            />
          ) : (
            nothingFound && <Text style={styles.muted}>{uiText('No matching models.')}</Text>
          )}
        </View>
      </View>
      {!!preferences.error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {preferences.error}
        </Text>
      )}
      {!searching && (
        <ModelOptions
          model={[
            choices.find((choice) => choice.id === selection)?.name ??
              harnessShortName(agent, acpInstallations),
            agent.model && modelName,
          ]
            .filter(Boolean)
            .join(' · ')}
        >
          {!!levels.length && (
            <ReasoningChoice
              value={agent.reasoning ?? ''}
              levels={levels}
              defaultLevel={selectedCatalogModel(catalog, agent.model)?.defaultReasoning}
              disabled={disabled}
              onChange={(reasoning) =>
                choose(selection, changeModelSettings(agent, { reasoning }, catalog))
              }
            />
          )}
          {tiers.length > 1 && (
            <Choice
              row
              alignValue="trailing"
              label={uiText('Speed')}
              value={serviceTierValue(agent.serviceTier)}
              disabled={disabled}
              items={tiers}
              onChange={(serviceTier) => choose(selection, { ...agent, serviceTier })}
            />
          )}
          {options}
        </ModelOptions>
      )}
    </View>
  )
}

/** Rare upkeep of the model list. */
function CatalogSettings({
  manageHidden,
  onManageHidden,
  showLegacy,
  onShowLegacy,
  customName,
  customModel,
  disabled,
  connected,
  onCustom,
  onRefresh,
}: {
  manageHidden: boolean
  onManageHidden: (manage: boolean) => void
  showLegacy: boolean
  onShowLegacy: (show: boolean) => void
  /** The harness that receives a custom model. */
  customName: string | undefined
  customModel: string
  disabled: boolean
  connected: boolean
  onCustom: (model: string) => void
  onRefresh: () => void
}) {
  const uiText = useInterfaceText()
  const { colors, highContrast } = useTheme()
  const hairline = highContrast ? 1 : 0.5
  const [custom, setCustom] = useState<string>()
  const applyCustom = () => {
    const model = custom?.trim()
    if (model) onCustom(model)
  }
  return (
    <View style={{ gap: 10 }}>
      <View
        style={{
          borderRadius: designTokens.radius.card,
          borderWidth: highContrast ? 1 : 0,
          borderColor: colors.border,
          backgroundColor: colors.surface,
          overflow: 'hidden',
        }}
      >
        {[
          { label: uiText('Manage hidden models'), value: manageHidden, set: onManageHidden },
          { label: uiText('Legacy models'), value: showLegacy, set: onShowLegacy },
        ].map((control, index) => (
          <View
            key={control.label}
            style={{
              minHeight: 48,
              paddingHorizontal: 14,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              borderTopWidth: index ? hairline : 0,
              borderTopColor: colors.border,
            }}
          >
            <Text style={{ flex: 1, color: colors.text, fontSize: 16 }}>{control.label}</Text>
            <Switch
              accessibilityLabel={control.label}
              value={control.value}
              onValueChange={control.set}
              trackColor={{ true: colors.accent }}
            />
          </View>
        ))}
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Action
          variant="outline"
          compact
          label={uiText('Custom model…')}
          disabled={disabled || !customName}
          onPress={() => setCustom(custom === undefined ? customModel : undefined)}
        />
        <Action
          variant="outline"
          compact
          label={uiText('Refresh models')}
          disabled={!connected}
          onPress={onRefresh}
        />
      </View>
      {custom !== undefined && customName && (
        <View style={{ gap: 8 }}>
          <SearchField
            label={uiText('Custom model ID')}
            placeholder={uiText('{value0} model ID', { value0: customName })}
            value={custom}
            onChangeText={setCustom}
            autoFocus
            returnKeyType="done"
            onSubmitEditing={applyCustom}
          />
          <Action
            label={uiText('Use model')}
            disabled={disabled || !custom.trim()}
            onPress={applyCustom}
          />
        </View>
      )}
    </View>
  )
}
