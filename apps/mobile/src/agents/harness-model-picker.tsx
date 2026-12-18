import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Pressable, ScrollView, View } from 'react-native'
import {
  modelCatalogChoices,
  changeModelSettings,
  harnessShortName,
  modelReasoningLevels,
  modelServiceTiers,
  serviceTierValue,
  isNamedModelId,
  modelDisplayName,
  modelPreferenceKey,
  selectedCatalogModel,
  runtimeDefaultsSchema,
  type RuntimeDefaults,
  type ModelCatalog,
  type Agent,
  type HarnessIconProvider,
  type Task,
} from '@dovo/protocol'
import { runClientEffect } from '@dovo/client-runtime'
import * as runtimeProvider from '../runtime/connection/provider'
import type { Runtime } from '../runtime/connection/context'
import { useSelectedRuntime } from '../runtime/connection/selector'
import { useTheme } from '../ui/theme'
import { Text } from '../ui/content/text'
import { SearchField } from '../ui/controls/field'
import { Choice as ChoiceControl } from '../ui/controls/choice'
import { Action } from '../ui/controls/action'
import { Icon } from '../ui/controls/icon'
import { Switch } from '../ui/controls/switch'
import { HarnessIcon } from './harness-icon'
import { useModelCatalog } from './use-model-catalog'
import { selectedTaskHarness } from '../tasks/creation/harness-choices'

type HarnessChoice = {
  id: string
  name: string
  provider: Agent['provider']
  iconProvider?: HarnessIconProvider
}
type PickerProps = {
  task: Task
  agents: Agent[]
  choices: HarnessChoice[]
  selection: string
  agent: Agent
  disabled: boolean
  modelsOnly?: boolean
  options?: ReactNode
  onChange: (selection: string, agent: Agent) => void
}
type CatalogActions = { matches: (() => void)[]; refresh: () => void; catalog: ModelCatalog | null }
const pageSize = 40
const plain = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '')

const selectPickerProfile = (runtime: Runtime) => runtime.profile
const selectPickerConnected = (runtime: Runtime) => runtime.connected
const selectComputerModelPicker = (runtime: Runtime) => ({
  modelPreferences: runtime.snapshot?.defaults?.modelPreferences,
  acpInstallations: runtime.snapshot?.acpInstallations,
  callEffect: runtime.callEffect,
  connected: runtime.connected,
  profile: runtime.profile,
})

/** A single native sheet: provider groups, model filters and a separate options section. */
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
  const { modelPreferences, acpInstallations, callEffect, connected, profile } = useSelectedRuntime(
    runtimeProvider,
    selectComputerModelPicker,
  )
  const [filter, setFilter] = useState('all')
  const [query, setQuery] = useState('')
  const [custom, setCustom] = useState(false)
  const [favoritesExpanded, setFavoritesExpanded] = useState(true)
  const [catalogExpanded, setCatalogExpanded] = useState(false)
  const [manageHidden, setManageHidden] = useState(false)
  const [showLegacy, setShowLegacy] = useState(false)
  const [customId, setCustomId] = useState('')
  const catalogs = useRef(new Map<string, CatalogActions>())
  const { catalog, modelName } = useModelCatalog(agent)
  const [savedPreferences, setSavedPreferences] = useState<RuntimeDefaults['modelPreferences']>()
  const [preferenceError, setPreferenceError] = useState('')
  const [savingFavorite, setSavingFavorite] = useState(false)
  const snapshotPreferences = JSON.stringify(modelPreferences ?? {})
  useEffect(() => setSavedPreferences(undefined), [snapshotPreferences])
  const preferences = savedPreferences ?? modelPreferences ?? {}
  const providers = choices.filter(
    (choice) =>
      !choice.id.startsWith('agent:') || choice.provider === 'acp' || choice.id === selection,
  )
  const savedAgents = choices.filter((choice) => choice.id.startsWith('agent:'))
  const search = query.trim().toLowerCase()
  const computer = profile?.name || 'this computer'
  const efforts = modelReasoningLevels(catalog, agent.model)
  const customChoice =
    providers.find((choice) => choice.id === filter) ??
    providers.find((choice) => choice.id === selection)
  const customAgent =
    customChoice?.id === selection
      ? agent
      : customChoice
        ? selectedTaskHarness(task, agents, customChoice.id, acpInstallations)
        : undefined
  const choose = (id: string, next: Agent) => {
    if (!disabled) onChange(id, next)
  }
  const applyCustom = () => {
    const model = customId.trim()
    if (!model || !customAgent || !customChoice) return
    choose(
      customChoice.id,
      changeModelSettings(customAgent, { model }, catalogs.current.get(customChoice.id)?.catalog),
    )
  }
  const favorite = (candidate: Agent, model: string) =>
    !!preferences[modelPreferenceKey(candidate.provider, model, candidate.acpInstallationId)]
      ?.favorite
  const savePreference = (
    candidate: Agent,
    model: string,
    change: { favorite?: boolean; disabled?: boolean },
  ) => {
    if (!connected || savingFavorite) return
    setSavingFavorite(true)
    void runClientEffect(
      callEffect(
        '/api/agents/models/preference',
        {
          key: modelPreferenceKey(candidate.provider, model, candidate.acpInstallationId),
          ...change,
        },
        runtimeDefaultsSchema,
      ),
    )
      .then((result) => {
        setSavedPreferences(result.modelPreferences)
        setPreferenceError('')
      })
      .catch((failure: unknown) =>
        setPreferenceError(failure instanceof Error ? failure.message : String(failure)),
      )
      .finally(() => setSavingFavorite(false))
  }
  const toggleFavorite = (candidate: Agent, model: string) =>
    savePreference(candidate, model, { favorite: !favorite(candidate, model) })
  return (
    <View
      accessibilityLabel={uiText('Selected on {value0}: {value1}, {value2}', {
        value0: computer,
        value1:
          choices.find((choice) => choice.id === selection)?.name ??
          harnessShortName(agent, acpInstallations),
        value2: agent.model ? modelName : 'Provider default',
      })}
      style={{ gap: 12 }}
    >
      <View style={{ gap: 8 }}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          accessibilityLabel={uiText('Harnesses')}
          contentContainerStyle={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            paddingVertical: 2,
          }}
        >
          {providers.map((choice) => {
            const active = filter === choice.id
            return (
              <Pressable
                key={choice.id}
                accessibilityRole="button"
                accessibilityLabel={choice.name}
                accessibilityState={{ selected: active, disabled }}
                disabled={disabled}
                onPress={() => {
                  setFilter(active ? 'all' : choice.id)
                  setQuery('')
                  setCustom(false)
                }}
                style={{
                  minHeight: 36,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 6,
                  paddingHorizontal: 11,
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: active ? colors.accent : colors.border,
                  backgroundColor: active ? colors.selection : colors.surface,
                }}
              >
                <HarnessIcon provider={choice.iconProvider ?? choice.provider} size={15} />
                <Text
                  numberOfLines={1}
                  style={{
                    fontSize: 13,
                    fontWeight: active ? '600' : '500',
                    color: active ? colors.accent : colors.text,
                  }}
                >
                  {choice.name}
                </Text>
              </Pressable>
            )
          })}
        </ScrollView>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <SearchField
              label={uiText('Search harnesses and models')}
              placeholder={uiText('Find a model')}
              value={query}
              onChangeText={setQuery}
              onSubmitEditing={() => {
                const matches = [...catalogs.current.values()].flatMap((entry) => entry.matches)
                if (filter === 'agents') {
                  const matches = savedAgents.filter((choice) =>
                    choice.name.toLowerCase().includes(search),
                  )
                  if (matches.length === 1) {
                    const next = selectedTaskHarness(task, agents, matches[0].id, acpInstallations)
                    if (next) choose(matches[0].id, next)
                  }
                } else if (matches.length === 1) matches[0]?.()
              }}
            />
          </View>
          <View style={{ flexShrink: 0, maxWidth: 150 }}>
            <ChoiceControl
              label={uiText('Filter models')}
              hideLabel
              compact
              value={filter}
              items={[
                { id: 'all', name: uiText('All providers') },
                { id: 'favorites', name: uiText('Favorites') },
                ...(!modelsOnly ? [{ id: 'agents', name: uiText('Saved agents') }] : []),
                ...providers.map((choice) => ({ id: choice.id, name: choice.name })),
              ]}
              onChange={(value) => {
                setFilter(value)
                setQuery('')
                setCustom(false)
              }}
            />
          </View>
        </View>
        {efforts.length > 0 && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            accessibilityLabel={uiText('Quick reasoning level')}
            contentContainerStyle={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}
          >
            {[
              { id: '', name: uiText('Default') },
              ...efforts,
              ...(agent.reasoning && !efforts.some((effort) => effort.id === agent.reasoning)
                ? [{ id: agent.reasoning, name: agent.reasoning }]
                : []),
            ].map((effort) => {
              const active = (agent.reasoning ?? '') === effort.id
              return (
                <Pressable
                  key={effort.id || '__default__'}
                  accessibilityRole="button"
                  accessibilityLabel={uiText('Reasoning {value0}', { value0: effort.name })}
                  accessibilityState={{ selected: active, disabled }}
                  disabled={disabled}
                  onPress={() =>
                    choose(selection, changeModelSettings(agent, { reasoning: effort.id }, catalog))
                  }
                  style={{
                    minHeight: 32,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 4,
                    paddingHorizontal: 10,
                    borderRadius: 999,
                    borderWidth: 1,
                    borderColor: active ? colors.accent : colors.border,
                    backgroundColor: active ? colors.selection : colors.surface,
                    opacity: disabled ? 0.45 : 1,
                  }}
                >
                  {effort.id === 'ultra' && (
                    <Icon name="ultra" size={12} color={active ? colors.accent : colors.muted} />
                  )}
                  <Text
                    numberOfLines={1}
                    style={{
                      fontSize: 12,
                      fontWeight: active ? '600' : '500',
                      color: active ? colors.accent : colors.text,
                    }}
                  >
                    {effort.name}
                  </Text>
                </Pressable>
              )
            })}
          </ScrollView>
        )}
      </View>
      <View
        accessibilityLabel={
          filter === 'agents' ? uiText('Saved agents') : uiText('Available models')
        }
        style={{ gap: 8 }}
      >
        {filter === 'all' &&
          (() => {
            const pinned: Array<{
              key: string
              choice: HarnessChoice
              candidate: Agent
              modelId: string
              modelName: string
              isSelected: boolean
            }> = []
            for (const choice of providers) {
              const candidate =
                choice.id === selection
                  ? agent
                  : selectedTaskHarness(task, agents, choice.id, acpInstallations)
              if (!candidate) continue
              for (const [prefKey, pref] of Object.entries(preferences ?? {})) {
                if (!pref?.favorite || pref.disabled) continue
                const prefix = candidate.acpInstallationId
                  ? `${candidate.provider}:${candidate.acpInstallationId}:`
                  : `${candidate.provider}:`
                if (!prefKey.startsWith(prefix)) continue
                const modelId = prefKey.slice(prefix.length)
                if (!modelId) continue
                const label = modelDisplayName(modelId)
                if (
                  search &&
                  !label.toLowerCase().includes(search) &&
                  !modelId.toLowerCase().includes(search) &&
                  !choice.name.toLowerCase().includes(search)
                )
                  continue
                pinned.push({
                  key: `${choice.id}:${modelId}`,
                  choice,
                  candidate,
                  modelId,
                  modelName: label,
                  isSelected: choice.id === selection && candidate.model === modelId,
                })
              }
            }
            if (!pinned.length) return null
            return (
              <View style={{ gap: 4 }}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={uiText('Favorite models')}
                  accessibilityState={{ expanded: favoritesExpanded }}
                  onPress={() => setFavoritesExpanded((v) => !v)}
                  style={{
                    minHeight: 38,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 6,
                    paddingHorizontal: 4,
                  }}
                >
                  <Icon name="star" size={14} color={colors.accent} />
                  <Text style={[styles.muted, { fontSize: 13, fontWeight: '600', flex: 1 }]}>
                    {uiText('Favorites')}
                  </Text>
                  <View style={{ transform: [{ rotate: favoritesExpanded ? '180deg' : '0deg' }] }}>
                    <Icon name="down" size={12} color={colors.muted} />
                  </View>
                </Pressable>
                {favoritesExpanded && (
                  <View
                    style={{
                      backgroundColor: colors.surface,
                      borderRadius: 16,
                      overflow: 'hidden',
                    }}
                  >
                    {pinned.map((entry, idx) => (
                      <View
                        key={entry.key}
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          paddingHorizontal: 12,
                          borderTopWidth: idx ? 1 : 0,
                          borderTopColor: colors.border,
                        }}
                      >
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={entry.modelName}
                          accessibilityState={{ selected: entry.isSelected, disabled }}
                          disabled={disabled}
                          onPress={() =>
                            choose(
                              entry.choice.id,
                              changeModelSettings(
                                entry.candidate,
                                { model: entry.modelId },
                                catalogs.current.get(entry.choice.id)?.catalog,
                              ),
                            )
                          }
                          style={({ pressed }) => ({
                            flex: 1,
                            minHeight: 44,
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 8,
                            paddingVertical: 8,
                            opacity: pressed ? 0.65 : 1,
                          })}
                        >
                          <HarnessIcon
                            provider={entry.choice.iconProvider ?? entry.choice.provider}
                            size={16}
                          />
                          <Text
                            numberOfLines={1}
                            style={{ flex: 1, fontSize: 15, fontWeight: '500', color: colors.text }}
                          >
                            {entry.modelName}
                          </Text>
                          {entry.isSelected && (
                            <Icon name="check" size={16} color={colors.accent} />
                          )}
                        </Pressable>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={uiText('Remove {value0} from favorites', {
                            value0: entry.modelName,
                          })}
                          disabled={!connected || savingFavorite}
                          onPress={() => toggleFavorite(entry.candidate, entry.modelId)}
                          style={{
                            width: 36,
                            height: 36,
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          <Icon name="star" size={15} color={colors.accent} />
                        </Pressable>
                      </View>
                    ))}
                  </View>
                )}
              </View>
            )
          })()}
        {filter === 'agents' ? (
          <>
            {savedAgents
              .filter((choice) => !search || choice.name.toLowerCase().includes(search))
              .map((choice) => (
                <Pressable
                  key={choice.id}
                  accessibilityRole="button"
                  accessibilityLabel={choice.name}
                  accessibilityState={{ selected: selection === choice.id, disabled }}
                  disabled={disabled}
                  onPress={() => {
                    const next = selectedTaskHarness(task, agents, choice.id, acpInstallations)
                    if (next) choose(choice.id, next)
                  }}
                  style={{
                    minHeight: 44,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 10,
                    padding: 12,
                    borderRadius: 16,
                    backgroundColor: colors.surface,
                  }}
                >
                  <HarnessIcon provider={choice.iconProvider ?? choice.provider} size={18} />
                  <Text style={{ flex: 1, color: colors.text }}>{choice.name}</Text>
                  {selection === choice.id && <Icon name="check" size={16} color={colors.accent} />}
                </Pressable>
              ))}
            {!savedAgents.some(
              (choice) => !search || choice.name.toLowerCase().includes(search),
            ) && (
              <Text style={styles.muted}>
                {savedAgents.length
                  ? uiText('No matching saved agents.')
                  : uiText('No saved agents. Create one in Settings.')}
              </Text>
            )}
          </>
        ) : (
          providers
            .filter((choice) => ['all', 'favorites'].includes(filter) || choice.id === filter)
            .sort((a, b) => Number(b.id === selection) - Number(a.id === selection))
            .map((choice) => {
              const candidate =
                choice.id === selection
                  ? agent
                  : selectedTaskHarness(task, agents, choice.id, acpInstallations)
              return (
                candidate && (
                  <ProviderModels
                    key={choice.id}
                    choice={choice}
                    candidate={candidate}
                    selected={choice.id === selection}
                    narrowed={filter !== 'all' || !!search}
                    query={query}
                    favoritesOnly={filter === 'favorites'}
                    preferences={preferences}
                    disabled={disabled}
                    favoriteDisabled={!connected || savingFavorite}
                    favorite={favorite}
                    toggleFavorite={toggleFavorite}
                    onChoose={(next) => choose(choice.id, next)}
                    actions={catalogs.current}
                    allowCustom={customChoice?.id === choice.id}
                    manageHidden={manageHidden}
                    showLegacy={showLegacy}
                    toggleHidden={(model) =>
                      savePreference(candidate, model, {
                        disabled:
                          !preferences[
                            modelPreferenceKey(
                              candidate.provider,
                              model,
                              candidate.acpInstallationId,
                            )
                          ]?.disabled,
                      })
                    }
                  />
                )
              )
            })
        )}
      </View>
      <View style={{ gap: 6 }}>
        <Text style={[styles.muted, { fontSize: 13, paddingHorizontal: 12 }]}>
          <InterfaceText>{'Options'}</InterfaceText>
        </Text>
        <View style={{ backgroundColor: colors.surface, borderRadius: 16, overflow: 'hidden' }}>
          <ChoiceControl
            row
            label={uiText('Reasoning level')}
            value={agent.reasoning ?? ''}
            disabled={disabled}
            items={[
              { id: '', name: uiText('Provider default') },
              ...efforts,
              ...(agent.reasoning && !efforts.some((effort) => effort.id === agent.reasoning)
                ? [{ id: agent.reasoning, name: agent.reasoning }]
                : []),
            ].map((effort) => (effort.id === 'ultra' ? { ...effort, icon: 'ultra' } : effort))}
            onChange={(reasoning) =>
              choose(selection, changeModelSettings(agent, { reasoning }, catalog))
            }
          />
          {!modelsOnly && agent.provider === 'codex' && (
            <ChoiceControl
              row
              label={uiText('Speed')}
              value={serviceTierValue(agent.serviceTier)}
              disabled={disabled}
              items={modelServiceTiers(catalog, agent.model, agent.serviceTier)}
              onChange={(serviceTier) => choose(selection, { ...agent, serviceTier })}
            />
          )}
          {options}
        </View>
      </View>
      {!!preferenceError && (
        <Text accessibilityRole="alert" style={styles.error}>
          {preferenceError}
        </Text>
      )}
      <Action
        secondary
        label={catalogExpanded ? uiText('Hide catalog settings') : uiText('Catalog settings')}
        onPress={() => setCatalogExpanded(!catalogExpanded)}
      />
      {catalogExpanded && filter !== 'agents' && (
        <>
          <View style={{ backgroundColor: colors.surface, borderRadius: 16, overflow: 'hidden' }}>
            {[
              {
                label: uiText('Manage hidden models'),
                value: manageHidden,
                change: setManageHidden,
              },
              { label: uiText('Legacy models'), value: showLegacy, change: setShowLegacy },
            ].map((control, index) => (
              <View
                key={control.label}
                style={{
                  minHeight: 48,
                  paddingHorizontal: 14,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 8,
                  borderTopWidth: index ? 1 : 0,
                  borderTopColor: colors.border,
                }}
              >
                <Text style={{ flex: 1, color: colors.text, fontSize: 16 }}>{control.label}</Text>
                <Switch
                  accessibilityLabel={control.label}
                  value={control.value}
                  onValueChange={control.change}
                  trackColor={{ true: colors.accent }}
                />
              </View>
            ))}
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Action
                secondary
                label={uiText('Custom model…')}
                disabled={disabled || !customAgent}
                onPress={() => {
                  setCustom(!custom)
                  setCustomId(customAgent?.model ?? '')
                }}
              />
            </View>
            <Action
              secondary
              label={uiText('Refresh models')}
              disabled={!connected}
              onPress={() => {
                for (const entry of catalogs.current.values()) entry.refresh()
              }}
            />
          </View>
          {custom && customAgent && customChoice && (
            <View style={{ gap: 8 }}>
              <SearchField
                label={uiText('Custom model ID')}
                placeholder={uiText('{value0} model ID', { value0: customChoice.name })}
                value={customId}
                onChangeText={setCustomId}
                autoFocus
                returnKeyType="done"
                onSubmitEditing={applyCustom}
              />
              <Action
                label={uiText('Use model')}
                disabled={disabled || !customId.trim()}
                onPress={applyCustom}
              />
            </View>
          )}
        </>
      )}
    </View>
  )
}

function ProviderModels({
  choice,
  candidate,
  selected,
  narrowed,
  query,
  favoritesOnly,
  preferences,
  disabled,
  favoriteDisabled,
  favorite,
  toggleFavorite,
  onChoose,
  actions,
  allowCustom,
  manageHidden,
  showLegacy,
  toggleHidden,
}: {
  choice: HarnessChoice
  candidate: Agent
  selected: boolean
  narrowed: boolean
  query: string
  favoritesOnly: boolean
  preferences: RuntimeDefaults['modelPreferences']
  disabled: boolean
  favoriteDisabled: boolean
  favorite: (candidate: Agent, model: string) => boolean
  toggleFavorite: (candidate: Agent, model: string) => void
  onChoose: (agent: Agent) => void
  actions: Map<string, CatalogActions>
  allowCustom: boolean
  manageHidden: boolean
  showLegacy: boolean
  toggleHidden: (model: string) => void
}) {
  const uiText = useInterfaceText()

  const { colors, styles } = useTheme()
  const connected = useSelectedRuntime(runtimeProvider, selectPickerConnected)
  const [expanded, setExpanded] = useState(selected)
  const [limit, setLimit] = useState(pageSize)
  const open = narrowed || expanded
  const { catalog, loading, error, refresh, canDiscover } = useModelCatalog(candidate, open)
  const search = query.trim().toLowerCase()
  useEffect(() => setLimit(pageSize), [query, favoritesOnly])
  const matches = (...values: string[]) =>
    !search || values.some((value) => value.toLowerCase().includes(search))
  const resolvedModelId = selectedCatalogModel(catalog, candidate.model)?.id || candidate.model
  const models = modelCatalogChoices(catalog?.models ?? [])
    .filter(
      (model) =>
        isNamedModelId(model.id, candidate.provider) &&
        (manageHidden ||
          ((showLegacy || !model.hidden || favorite(candidate, model.id)) &&
            !preferences?.[
              modelPreferenceKey(candidate.provider, model.id, candidate.acpInstallationId)
            ]?.disabled) ||
          (selected && model.id === resolvedModelId)) &&
        (!favoritesOnly || favorite(candidate, model.id)) &&
        matches(model.name, model.id, choice.name),
    )
    .sort((a, b) => Number(favorite(candidate, b.id)) - Number(favorite(candidate, a.id)))
  const savedCustom =
    !favoritesOnly &&
    isNamedModelId(candidate.model, candidate.provider) &&
    !catalog?.models.some((model) => model.id === candidate.model) &&
    matches(candidate.model, modelDisplayName(candidate.model), choice.name)
  const typed = query.trim()
  const customSearch =
    allowCustom &&
    !favoritesOnly &&
    isNamedModelId(typed, candidate.provider) &&
    !/\s/.test(typed) &&
    !models.length &&
    !(savedCustom && candidate.model === typed)
  const choose = (model: string) => {
    if (
      !disabled &&
      !preferences?.[modelPreferenceKey(candidate.provider, model, candidate.acpInstallationId)]
        ?.disabled
    )
      onChoose(changeModelSettings(candidate, { model }, catalog))
  }
  useEffect(() => {
    if (open)
      actions.set(choice.id, {
        catalog,
        matches: [
          ...models.map((model) => () => choose(model.id)),
          ...(savedCustom ? [() => choose(candidate.model)] : []),
          ...(customSearch ? [() => choose(typed)] : []),
        ],
        refresh: () => {
          if (canDiscover && !loading) refresh()
        },
      })
    else actions.delete(choice.id)
    return () => {
      actions.delete(choice.id)
    }
  })
  const shown = models.filter(
    (model, index) => index < limit || (selected && model.id === resolvedModelId),
  )
  const rows = [
    ...shown.map((model) => ({ id: model.id, name: model.name })),
    ...(savedCustom
      ? [{ id: candidate.model, name: modelDisplayName(candidate.model), custom: true }]
      : []),
    ...(customSearch ? [{ id: typed, name: `Use “${typed}”`, typed: true }] : []),
  ]
  return (
    <View style={{ gap: 4 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={uiText('{value0} models', { value0: choice.name })}
        accessibilityState={{ expanded: open }}
        onPress={() => setExpanded(!expanded)}
        disabled={narrowed}
        style={{
          minHeight: 44,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          paddingHorizontal: 4,
        }}
      >
        <HarnessIcon provider={choice.iconProvider ?? choice.provider} size={15} />
        <Text style={[styles.muted, { fontSize: 14, fontWeight: '500', flex: 1 }]}>
          {choice.name}
        </Text>
        {!narrowed && (
          <View style={{ transform: [{ rotate: open ? '180deg' : '0deg' }] }}>
            <Icon name="down" size={12} color={colors.muted} />
          </View>
        )}
      </Pressable>
      {open && (
        <>
          <View style={{ backgroundColor: colors.surface, borderRadius: 16, overflow: 'hidden' }}>
            {rows.map((model, index) => (
              <View
                key={model.id}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  paddingHorizontal: 12,
                  borderTopWidth: index ? 1 : 0,
                  borderTopColor: colors.border,
                }}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={
                    'typed' in model
                      ? uiText('Use custom model {value0}', { value0: model.id })
                      : 'custom' in model
                        ? uiText('{value0} (saved/custom)', { value0: model.name })
                        : model.name
                  }
                  accessibilityState={{
                    selected: selected && model.id === resolvedModelId,
                    disabled:
                      disabled ||
                      !!preferences?.[
                        modelPreferenceKey(
                          candidate.provider,
                          model.id,
                          candidate.acpInstallationId,
                        )
                      ]?.disabled,
                  }}
                  disabled={
                    disabled ||
                    !!preferences?.[
                      modelPreferenceKey(candidate.provider, model.id, candidate.acpInstallationId)
                    ]?.disabled
                  }
                  onPress={() => choose(model.id)}
                  style={({ pressed }) => ({
                    flex: 1,
                    minWidth: 0,
                    minHeight: 44,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 8,
                    paddingVertical: 8,
                    opacity:
                      disabled ||
                      preferences?.[
                        modelPreferenceKey(
                          candidate.provider,
                          model.id,
                          candidate.acpInstallationId,
                        )
                      ]?.disabled
                        ? 0.45
                        : pressed
                          ? 0.6
                          : 1,
                  })}
                >
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <Text
                      numberOfLines={1}
                      style={{ fontSize: 16, fontWeight: '500', color: colors.text }}
                    >
                      {model.name}
                    </Text>
                    {plain(modelDisplayName(model.id)) !== plain(model.name) &&
                      !('typed' in model) && (
                        <Text numberOfLines={1} style={[styles.muted, { fontSize: 12 }]}>
                          {model.id}
                        </Text>
                      )}
                  </View>
                  {selected && model.id === resolvedModelId && (
                    <Icon name="check" size={16} color={colors.accent} />
                  )}
                </Pressable>
                {manageHidden && !('typed' in model) && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`${preferences?.[modelPreferenceKey(candidate.provider, model.id, candidate.acpInstallationId)]?.disabled ? uiText('Show') : uiText('Hide')} ${model.name}`}
                    disabled={favoriteDisabled}
                    onPress={() => toggleHidden(model.id)}
                    style={{
                      width: 44,
                      minHeight: 44,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Icon
                      name="preview"
                      size={17}
                      color={
                        preferences?.[
                          modelPreferenceKey(
                            candidate.provider,
                            model.id,
                            candidate.acpInstallationId,
                          )
                        ]?.disabled
                          ? colors.muted
                          : colors.accent
                      }
                    />
                  </Pressable>
                )}
                {!('typed' in model) && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`${favorite(candidate, model.id) ? uiText('Unfavorite') : uiText('Favorite')} ${model.name}`}
                    accessibilityState={{
                      selected: favorite(candidate, model.id),
                      disabled: favoriteDisabled,
                    }}
                    disabled={favoriteDisabled}
                    onPress={() => toggleFavorite(candidate, model.id)}
                    style={{
                      width: 44,
                      minHeight: 44,
                      alignItems: 'center',
                      justifyContent: 'center',
                      opacity: favoriteDisabled ? 0.45 : 1,
                    }}
                  >
                    <Icon
                      name="star"
                      size={18}
                      filled={favorite(candidate, model.id)}
                      color={favorite(candidate, model.id) ? colors.accent : colors.muted}
                    />
                  </Pressable>
                )}
              </View>
            ))}
          </View>
          {models.length > shown.length && (
            <Action
              secondary
              label={uiText('Show {value0} more models', {
                value0: Math.min(pageSize, models.length - shown.length),
              })}
              onPress={() => setLimit(limit + pageSize)}
            />
          )}
          {loading && (
            <Text style={styles.muted}>
              <InterfaceText>{'Loading models…'}</InterfaceText>
            </Text>
          )}
          {!loading && !rows.length && (
            <Text style={styles.muted}>
              {favoritesOnly
                ? search
                  ? uiText('No matching favorites.')
                  : uiText('No favorite models for this harness.')
                : uiText('No matching models.')}
            </Text>
          )}
          {!connected && !!catalog && (
            <Text style={styles.muted}>
              <InterfaceText>{'Offline · saved list'}</InterfaceText>
            </Text>
          )}
          {!!error && (
            <Text accessibilityRole="alert" style={styles.error}>
              {error}
            </Text>
          )}
        </>
      )}
    </View>
  )
}
