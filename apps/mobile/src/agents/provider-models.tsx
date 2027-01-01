import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useState, type ReactNode } from 'react'
import { Pressable, View } from 'react-native'
import {
  changeModelSettings,
  isNamedModelId,
  modelCatalogChoices,
  modelDisplayName,
  selectedCatalogModel,
  type Agent,
  type HarnessIconProvider,
  type ModelCatalog,
} from '@dovo/protocol'
import { designTokens } from '@dovo/design'
import * as runtimeProvider from '../runtime/connection/provider'
import type { Runtime } from '../runtime/connection/context'
import { useSelectedRuntime } from '../runtime/connection/selector'
import { Icon } from '../ui/controls/icon'
import { Text } from '../ui/content/text'
import { useTheme } from '../ui/theme'
import { HarnessIcon } from './harness-icon'
import { useModelCatalog } from './use-model-catalog'
import type { ModelPreferences } from './use-model-preferences'

export type HarnessChoice = {
  id: string
  name: string
  provider: Agent['provider']
  iconProvider?: HarnessIconProvider
}
export type ProviderResults = {
  catalog: ModelCatalog | null
  matches: (() => void)[]
  refresh: () => void
}
export type ProviderStatus = { count: number; loading: boolean }

const selectConnected = (runtime: Runtime) => runtime.connected
const firstModels = 6
const pageSize = 40
const plain = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '')
/** "claude-opus-5-6" adds nothing to "Opus 5.6", while a provider path always does. */
const restatesName = (id: string, name: string) =>
  plain(modelDisplayName(id)) === plain(name) ||
  (!id.includes('/') && plain(id).endsWith(plain(name)))

/** The models of one harness. Search and Favorites put several of these under each other. */
export function ProviderModels({
  choice,
  candidate,
  selected,
  heading,
  query,
  favoritesOnly,
  preferences,
  disabled,
  manageHidden,
  showLegacy,
  onChoose,
  onResults,
  onStatus,
}: {
  choice: HarnessChoice
  candidate: Agent
  selected: boolean
  heading: boolean
  query: string
  favoritesOnly: boolean
  preferences: ModelPreferences
  disabled: boolean
  manageHidden: boolean
  showLegacy: boolean
  onChoose: (agent: Agent) => void
  onResults: (id: string, results: ProviderResults | null) => void
  onStatus: (id: string, status: ProviderStatus | null) => void
}) {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()
  const connected = useSelectedRuntime(runtimeProvider, selectConnected)
  const { catalog, loading, error, refresh, canDiscover } = useModelCatalog(candidate)
  const search = query.trim().toLowerCase()
  const firstPage = search || favoritesOnly ? pageSize : firstModels
  const [extra, setExtra] = useState(0)
  useEffect(() => setExtra(0), [query, favoritesOnly])

  const favorite = (model: string) => !!preferences.of(candidate, model)?.favorite
  const hidden = (model: string) => !!preferences.of(candidate, model)?.disabled
  const matches = (...values: string[]) =>
    !search || values.some((value) => value.toLowerCase().includes(search))
  const inUse = selectedCatalogModel(catalog, candidate.model)?.id || candidate.model
  const advertised = modelCatalogChoices(catalog?.models ?? [])
    .filter(
      (model) =>
        isNamedModelId(model.id, candidate.provider) &&
        (manageHidden ||
          ((showLegacy || !model.hidden || favorite(model.id)) && !hidden(model.id)) ||
          (selected && model.id === inUse)) &&
        (!favoritesOnly || favorite(model.id)) &&
        matches(model.name, model.id, choice.name),
    )
    .sort((a, b) => Number(favorite(b.id)) - Number(favorite(a.id)))
  // A saved or favorite model can be missing from the list this computer advertises.
  const unlisted = (favoritesOnly ? preferences.favoriteIds(candidate) : [candidate.model]).filter(
    (id) =>
      isNamedModelId(id, candidate.provider) &&
      !catalog?.models.some((model) => model.id === id) &&
      matches(id, modelDisplayName(id), choice.name),
  )
  const models = [
    ...advertised.map(({ id, name, isDefault }) => ({ id, name, isDefault, listed: true })),
    ...unlisted.map((id) => ({
      id,
      name: modelDisplayName(id),
      isDefault: false,
      listed: false,
    })),
  ]
  const limit = firstPage + extra
  // Showing two more rows costs less than a button that asks for them.
  const shown =
    models.length <= limit + 2
      ? models
      : models.filter((model, index) => index < limit || (selected && model.id === inUse))

  const choose = (model: string) => {
    if (!disabled && !hidden(model)) onChoose(changeModelSettings(candidate, { model }, catalog))
  }
  useEffect(() => {
    onResults(choice.id, {
      catalog,
      matches: models.map((model) => () => choose(model.id)),
      refresh: () => {
        if (canDiscover && !loading) refresh()
      },
    })
    return () => onResults(choice.id, null)
  })
  useEffect(() => {
    onStatus(choice.id, { count: models.length, loading })
  }, [models.length, loading])
  useEffect(() => () => onStatus(choice.id, null), [])

  if ((search || favoritesOnly) && !models.length && !loading && !error) return null
  // An agent that advertises no models still runs, on the model it picks itself.
  const unread = !catalog && (!connected || !!error)
  const onlyDefault = !models.length && !loading && !search && !favoritesOnly && !unread
  return (
    <View style={{ gap: 2 }}>
      {heading && (
        <ModelListHeading
          label={choice.name}
          icon={<HarnessIcon provider={choice.iconProvider ?? choice.provider} size={15} />}
        />
      )}
      {(!!shown.length || onlyDefault) && (
        <View style={{ gap: 2 }}>
          {onlyDefault && (
            <ModelRow
              name={uiText('Provider default')}
              label={uiText('Provider default')}
              selected={selected && !candidate.model}
              disabled={disabled}
              onChoose={() => onChoose(changeModelSettings(candidate, { model: '' }, catalog))}
            />
          )}
          {shown.map((model) => (
            <ModelRow
              key={model.id}
              name={model.name}
              note={restatesName(model.id, model.name) ? undefined : model.id}
              isDefault={model.isDefault}
              label={
                model.listed
                  ? model.name
                  : uiText('{value0} (saved/custom)', { value0: model.name })
              }
              selected={selected && model.id === inUse}
              disabled={disabled || hidden(model.id)}
              onChoose={() => choose(model.id)}
            >
              {manageHidden && (
                <RowIconButton
                  label={`${hidden(model.id) ? uiText('Show') : uiText('Hide')} ${model.name}`}
                  disabled={preferences.readOnly}
                  onPress={() =>
                    preferences.save(candidate, model.id, { disabled: !hidden(model.id) })
                  }
                >
                  <Icon
                    name="preview"
                    size={17}
                    color={hidden(model.id) ? colors.muted : colors.accent}
                  />
                </RowIconButton>
              )}
              <RowIconButton
                label={`${favorite(model.id) ? uiText('Unfavorite') : uiText('Favorite')} ${model.name}`}
                selected={favorite(model.id)}
                disabled={preferences.readOnly}
                onPress={() =>
                  preferences.save(candidate, model.id, { favorite: !favorite(model.id) })
                }
              >
                <Icon
                  name="star"
                  size={18}
                  filled={favorite(model.id)}
                  color={favorite(model.id) ? colors.accent : colors.muted}
                />
              </RowIconButton>
            </ModelRow>
          ))}
        </View>
      )}
      {models.length > shown.length && (
        <Pressable
          accessibilityRole="button"
          onPress={() => setExtra(extra + pageSize)}
          style={({ pressed }) => ({
            minHeight: designTokens.touchTarget,
            justifyContent: 'center',
            paddingHorizontal: 12,
            borderRadius: 8,
            backgroundColor: pressed ? colors.selection : 'transparent',
          })}
        >
          <Text style={[styles.muted, { fontSize: 15 }]}>
            {uiText('Show {value0} more models', {
              value0: Math.min(pageSize, models.length - shown.length),
            })}
          </Text>
        </Pressable>
      )}
      {loading && <Text style={styles.muted}>{uiText('Loading models…')}</Text>}
      {!connected && !!catalog && (
        <Text style={styles.muted}>{uiText('Offline · saved list')}</Text>
      )}
      {!connected && !catalog && !models.length && (
        <Text style={styles.muted}>
          {uiText('Connect to discover models and reasoning levels.')}
        </Text>
      )}
      {!!error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
    </View>
  )
}

export function ModelListHeading({ label, icon }: { label: string; icon: ReactNode }) {
  const { styles } = useTheme()
  return (
    <View
      style={{
        minHeight: 30,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 12,
      }}
    >
      {icon}
      <Text numberOfLines={1} style={[styles.muted, { flex: 1, fontSize: 13, fontWeight: '600' }]}>
        {label}
      </Text>
    </View>
  )
}

/** One line per model: what it is called, and a check on the one in use. */
export function ModelRow({
  name,
  note,
  icon,
  isDefault,
  label,
  selected,
  disabled,
  onChoose,
  children,
}: {
  name: string
  /** Tells two models with the same name apart. */
  note?: string
  icon?: ReactNode
  isDefault?: boolean
  label: string
  selected: boolean
  disabled: boolean
  onChoose: () => void
  children?: ReactNode
}) {
  const uiText = useInterfaceText()
  const { colors, styles, highContrast } = useTheme()
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        borderRadius: designTokens.radius.control,
        borderWidth: highContrast && selected ? 1 : 0,
        borderColor: colors.text,
        backgroundColor: selected ? colors.selection : 'transparent',
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ selected, disabled }}
        disabled={disabled}
        onPress={onChoose}
        style={({ pressed }) => ({
          flex: 1,
          minWidth: 0,
          minHeight: 46,
          paddingLeft: 12,
          paddingRight: children ? 0 : 12,
          borderRadius: designTokens.radius.control,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          backgroundColor: pressed ? colors.selection : 'transparent',
          opacity: disabled ? 0.45 : 1,
          transform: [{ scale: selected && pressed ? 0.98 : 1 }],
        })}
      >
        {icon}
        <Text
          numberOfLines={1}
          style={{
            flexShrink: 1,
            fontSize: 16,
            fontWeight: selected ? '600' : '500',
            color: colors.text,
          }}
        >
          {name}
        </Text>
        {!!note && (
          <Text numberOfLines={1} style={[styles.muted, { flexShrink: 2, fontSize: 12 }]}>
            {note}
          </Text>
        )}
        {isDefault && (
          <Text style={[styles.muted, { flexShrink: 0, fontSize: 12 }]}>{uiText('Default')}</Text>
        )}
        <View style={{ flexGrow: 1 }} />
        {selected && <Icon name="check" size={16} color={colors.accent} />}
      </Pressable>
      {children}
    </View>
  )
}

function RowIconButton({
  label,
  selected,
  disabled,
  onPress,
  children,
}: {
  label: string
  selected?: boolean
  disabled: boolean
  onPress: () => void
  children: ReactNode
}) {
  const { colors } = useTheme()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        width: designTokens.touchTarget,
        minHeight: designTokens.touchTarget,
        borderRadius: 10,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: pressed ? colors.selection : 'transparent',
        opacity: disabled ? 0.45 : 1,
        transform: [{ scale: pressed ? 0.96 : 1 }],
      })}
    >
      {children}
    </Pressable>
  )
}
