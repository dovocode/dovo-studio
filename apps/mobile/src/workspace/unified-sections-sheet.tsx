import { useState } from 'react'
import { Pressable, View } from 'react-native'
import {
  addUnifiedWorkspaceSection,
  applyUnifiedWorkspacePreset,
  cloneSectionFilter,
  cloneUnifiedWorkspaceSections,
  defaultUnifiedWorkspaceSections,
  isSectionFilterDraftValid,
  moveUnifiedWorkspaceSection,
  normalizeUnifiedWorkspaceSections,
  removeUnifiedWorkspaceSection,
  sameUnifiedWorkspaceSections,
  statusUnifiedWorkspaceSections,
  summarizeSectionFilter,
  unifiedSectionFilterFieldDefs,
  unifiedSectionItemKindLabels,
  unifiedSectionItemKinds,
  unifiedSectionStatusFilterLabels,
  unifiedSectionStatusFilters,
  updateUnifiedWorkspaceSection,
  type SectionFilterSuggestions,
  type UnifiedSectionFilter,
  type UnifiedSectionFilterField,
  type UnifiedSectionItemKind,
  type UnifiedSectionStatusFilter,
  type UnifiedWorkspaceSection,
  type UnifiedWorkspaceSectionsConfig,
} from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  updateMobilePreferences,
  useMobilePreferences,
} from '../runtime/preferences/app-preferences'
import { SettingsSwitchRow } from '../screens/settings-group'
import { Text } from '../ui/content/text'
import { Action } from '../ui/controls/action'
import { Choice } from '../ui/controls/choice'
import { Field } from '../ui/controls/field'
import { Icon } from '../ui/controls/icon'
import { SectionFilterEditor } from '../ui/controls/section-filter-editor'
import { Sheet } from '../ui/layout/sheet'
import { useTheme } from '../ui/theme'

type SectionDraft = {
  name: string
  kinds: UnifiedSectionItemKind[]
  status: UnifiedSectionStatusFilter
  filter?: UnifiedSectionFilter
}

const emptyDraft = (): SectionDraft => ({
  name: '',
  kinds: ['thread'],
  status: 'all',
  filter: undefined,
})

function toggleKind(
  kinds: readonly UnifiedSectionItemKind[],
  kind: UnifiedSectionItemKind,
): UnifiedSectionItemKind[] {
  return kinds.includes(kind) ? kinds.filter((entry) => entry !== kind) : [...kinds, kind]
}

function SectionDraftEditor({
  draft,
  nameLabel,
  submitLabel,
  suggestions,
  onChange,
  onSubmit,
  onCancel,
}: {
  draft: SectionDraft
  nameLabel: string
  submitLabel: string
  suggestions?: SectionFilterSuggestions<UnifiedSectionFilterField>
  onChange: (next: SectionDraft) => void
  onSubmit: () => void
  onCancel: () => void
}) {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()
  const valid =
    draft.name.trim().length > 0 &&
    draft.kinds.length > 0 &&
    isSectionFilterDraftValid(draft.filter, unifiedSectionFilterFieldDefs)

  return (
    <View
      style={{
        gap: 12,
        padding: 12,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.elevated,
      }}
    >
      <Field
        label={nameLabel}
        placeholder={uiText('e.g. Dev tools')}
        value={draft.name}
        onChangeText={(name) => onChange({ ...draft, name })}
      />
      <View style={{ gap: 6 }}>
        <Text style={styles.muted}>{uiText('Included item types')}</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {unifiedSectionItemKinds.map((kind) => {
            const selected = draft.kinds.includes(kind)
            const label = uiText(unifiedSectionItemKindLabels[kind])
            return (
              <Pressable
                key={kind}
                accessibilityRole="button"
                accessibilityLabel={`${nameLabel}: ${label}`}
                accessibilityState={{ selected }}
                onPress={() => onChange({ ...draft, kinds: toggleKind(draft.kinds, kind) })}
                style={{
                  minHeight: 36,
                  paddingHorizontal: 12,
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: selected ? colors.accent : colors.border,
                  backgroundColor: selected ? colors.selection : 'transparent',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Text style={[styles.caption, { color: selected ? colors.accent : colors.text }]}>
                  {label}
                </Text>
              </Pressable>
            )
          })}
        </View>
      </View>
      <Choice
        label={uiText('Status filter')}
        value={draft.status}
        items={unifiedSectionStatusFilters.map((status) => ({
          id: status,
          name: uiText(unifiedSectionStatusFilterLabels[status]),
        }))}
        onChange={(value) => {
          if (unifiedSectionStatusFilters.includes(value as UnifiedSectionStatusFilter)) {
            onChange({ ...draft, status: value as UnifiedSectionStatusFilter })
          }
        }}
      />
      <SectionFilterEditor
        fields={unifiedSectionFilterFieldDefs}
        value={draft.filter}
        suggestions={suggestions}
        onChange={(filter) => onChange({ ...draft, filter })}
      />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <View style={{ flex: 1 }}>
          <Action secondary label={uiText('Cancel')} onPress={onCancel} />
        </View>
        <View style={{ flex: 1 }}>
          <Action label={submitLabel} disabled={!valid} onPress={onSubmit} />
        </View>
      </View>
    </View>
  )
}

export function UnifiedSectionsSheet({
  onClose,
  suggestions,
}: {
  onClose: () => void
  suggestions?: SectionFilterSuggestions<UnifiedSectionFilterField>
}) {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()
  const preferences = useMobilePreferences()
  const config = normalizeUnifiedWorkspaceSections(preferences.unifiedWorkspaceSections)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editDraft, setEditDraft] = useState<SectionDraft>(emptyDraft)
  const [adding, setAdding] = useState(false)
  const [addDraft, setAddDraft] = useState<SectionDraft>(emptyDraft)

  const save = (next: UnifiedWorkspaceSectionsConfig) => {
    updateMobilePreferences({ unifiedWorkspaceSections: next })
  }
  const isDefault = sameUnifiedWorkspaceSections(config, defaultUnifiedWorkspaceSections)
  const isByTypePreset = sameUnifiedWorkspaceSections(
    { ...config, pinAllOnTop: defaultUnifiedWorkspaceSections.pinAllOnTop },
    defaultUnifiedWorkspaceSections,
  )
  const isByStatusPreset = sameUnifiedWorkspaceSections(
    { ...config, pinAllOnTop: statusUnifiedWorkspaceSections.pinAllOnTop },
    statusUnifiedWorkspaceSections,
  )

  const describeSection = (section: UnifiedWorkspaceSection) => {
    const kindsText =
      section.kinds.length === unifiedSectionItemKinds.length
        ? uiText('All types')
        : section.kinds.map((kind) => uiText(unifiedSectionItemKindLabels[kind])).join(', ')
    const parts = [kindsText]
    if (section.status !== 'all')
      parts.push(uiText(unifiedSectionStatusFilterLabels[section.status]))
    const filterSummary = summarizeSectionFilter(
      section.filter,
      unifiedSectionFilterFieldDefs,
      uiText,
    )
    if (filterSummary) parts.push(filterSummary)
    return parts.join(' · ')
  }

  return (
    <Sheet size="full" title={uiText('Customize workspace sections')} onClose={onClose}>
      <View style={{ gap: 14 }}>
        <Text style={styles.muted}>
          {uiText(
            'Choose how Directors, Threads, Browser pages, and Terminals are grouped. Items appear in the first matching section, empty sections stay hidden, and unmatched active items appear in Other.',
          )}
        </Text>

        <View
          style={{
            borderRadius: 12,
            borderWidth: 1,
            borderColor: colors.border,
            overflow: 'hidden',
          }}
        >
          <SettingsSwitchRow
            first
            label={uiText('Keep pinned items on top')}
            value={config.pinAllOnTop}
            onValueChange={(value) => save({ ...config, pinAllOnTop: value })}
          />
          <SettingsSwitchRow
            label={uiText('Nested tabs')}
            value={preferences.browserNestedTabsEnabled !== false}
            onValueChange={(value) => updateMobilePreferences({ browserNestedTabsEnabled: value })}
          />
          <SettingsSwitchRow
            label={uiText('Tab groups')}
            value={preferences.browserTabGroupsEnabled !== false}
            onValueChange={(value) => updateMobilePreferences({ browserTabGroupsEnabled: value })}
          />
        </View>

        <View style={{ flexDirection: 'row', gap: 8 }}>
          <View style={{ flex: 1 }}>
            <Action
              secondary={!isByTypePreset}
              label={uiText('By type')}
              onPress={() => {
                setEditingId(null)
                save(applyUnifiedWorkspacePreset(config, 'by-type'))
              }}
            />
          </View>
          <View style={{ flex: 1 }}>
            <Action
              secondary={!isByStatusPreset}
              label={uiText('By status')}
              onPress={() => {
                setEditingId(null)
                save(applyUnifiedWorkspacePreset(config, 'by-status'))
              }}
            />
          </View>
        </View>

        <View style={{ gap: 8 }}>
          {config.sections.map((section, index) => (
            <View
              key={section.id}
              testID={`Unified section ${section.id}`}
              style={{
                borderRadius: 12,
                borderWidth: 1,
                borderColor: colors.border,
                padding: 10,
                gap: 8,
                opacity: section.enabled ? 1 : 0.65,
              }}
            >
              {editingId === section.id ? (
                <SectionDraftEditor
                  draft={editDraft}
                  nameLabel={uiText('Edit section name')}
                  submitLabel={uiText('Save')}
                  suggestions={suggestions}
                  onChange={setEditDraft}
                  onSubmit={() => {
                    save(
                      updateUnifiedWorkspaceSection(config, section.id, {
                        name: editDraft.name,
                        kinds: editDraft.kinds,
                        status: editDraft.status,
                        filter: editDraft.filter,
                      }),
                    )
                    setEditingId(null)
                  }}
                  onCancel={() => setEditingId(null)}
                />
              ) : (
                <>
                  <SettingsSwitchRow
                    first
                    label={uiText(section.name)}
                    value={section.enabled}
                    onValueChange={(enabled) =>
                      save(updateUnifiedWorkspaceSection(config, section.id, { enabled }))
                    }
                  />
                  <Text style={[styles.muted, { paddingHorizontal: 16 }]}>
                    {describeSection(section)}
                  </Text>
                  <View
                    style={{
                      flexDirection: 'row',
                      justifyContent: 'flex-end',
                      gap: 4,
                      paddingHorizontal: 8,
                    }}
                  >
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={uiText('Move {name} up', { name: section.name })}
                      disabled={index === 0}
                      onPress={() => save(moveUnifiedWorkspaceSection(config, section.id, -1))}
                      style={{
                        minWidth: 44,
                        minHeight: 44,
                        alignItems: 'center',
                        justifyContent: 'center',
                        opacity: index === 0 ? 0.35 : 1,
                      }}
                    >
                      <Icon name="moveUp" size={16} color={colors.text} />
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={uiText('Move {name} down', { name: section.name })}
                      disabled={index === config.sections.length - 1}
                      onPress={() => save(moveUnifiedWorkspaceSection(config, section.id, 1))}
                      style={{
                        minWidth: 44,
                        minHeight: 44,
                        alignItems: 'center',
                        justifyContent: 'center',
                        opacity: index === config.sections.length - 1 ? 0.35 : 1,
                      }}
                    >
                      <Icon name="moveDown" size={16} color={colors.text} />
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={uiText('Edit {name} section', { name: section.name })}
                      onPress={() => {
                        setAdding(false)
                        setEditingId(section.id)
                        setEditDraft({
                          name: section.name,
                          kinds: [...section.kinds],
                          status: section.status,
                          filter: cloneSectionFilter(section.filter),
                        })
                      }}
                      style={{
                        minWidth: 44,
                        minHeight: 44,
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <Icon name="edit" size={16} color={colors.text} />
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={uiText('Remove {name} section', { name: section.name })}
                      disabled={config.sections.length <= 1}
                      onPress={() => save(removeUnifiedWorkspaceSection(config, section.id))}
                      style={{
                        minWidth: 44,
                        minHeight: 44,
                        alignItems: 'center',
                        justifyContent: 'center',
                        opacity: config.sections.length <= 1 ? 0.35 : 1,
                      }}
                    >
                      <Icon name="trash" size={16} color={colors.text} />
                    </Pressable>
                  </View>
                </>
              )}
            </View>
          ))}
        </View>

        {adding ? (
          <SectionDraftEditor
            draft={addDraft}
            nameLabel={uiText('New section name')}
            submitLabel={uiText('Add section')}
            suggestions={suggestions}
            onChange={setAddDraft}
            onSubmit={() => {
              const next = addUnifiedWorkspaceSection(config, {
                name: addDraft.name,
                kinds: addDraft.kinds,
                status: addDraft.status,
                filter: addDraft.filter,
              })
              if (next !== config) {
                save(next)
                setAddDraft(emptyDraft())
                setAdding(false)
              }
            }}
            onCancel={() => {
              setAdding(false)
              setAddDraft(emptyDraft())
            }}
          />
        ) : (
          <Action
            secondary
            label={uiText('Add custom section')}
            onPress={() => {
              setEditingId(null)
              setAddDraft(emptyDraft())
              setAdding(true)
            }}
          />
        )}

        <Action
          secondary
          label={uiText('Reset to defaults')}
          disabled={isDefault}
          onPress={() => {
            setEditingId(null)
            setAdding(false)
            save(cloneUnifiedWorkspaceSections(defaultUnifiedWorkspaceSections))
          }}
        />
      </View>
    </Sheet>
  )
}
