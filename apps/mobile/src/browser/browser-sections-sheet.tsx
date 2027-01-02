import { useState } from 'react'
import { Pressable, View } from 'react-native'
import {
  addBrowserOverviewSection,
  applyBrowserOverviewPreset,
  browserSectionFilterFieldDefs,
  browserSectionItemKindLabels,
  browserSectionItemKinds,
  browserSectionStatusFilterLabels,
  browserSectionStatusFilters,
  cloneBrowserOverviewSections,
  cloneSectionFilter,
  defaultBrowserOverviewSections,
  isSectionFilterDraftValid,
  moveBrowserOverviewSection,
  normalizeBrowserOverviewSections,
  removeBrowserOverviewSection,
  sameBrowserOverviewSections,
  statusBrowserOverviewSections,
  summarizeSectionFilter,
  updateBrowserOverviewSection,
  type BrowserOverviewSection,
  type BrowserOverviewSectionsConfig,
  type BrowserSectionFilter,
  type BrowserSectionFilterField,
  type BrowserSectionItemKind,
  type BrowserSectionStatusFilter,
  type SectionFilterSuggestions,
} from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  updateMobilePreferences,
  useMobilePreferences,
} from '../runtime/preferences/app-preferences'
import { Text } from '../ui/content/text'
import { Action } from '../ui/controls/action'
import { Choice } from '../ui/controls/choice'
import { Field } from '../ui/controls/field'
import { Icon } from '../ui/controls/icon'
import { SectionFilterEditor } from '../ui/controls/section-filter-editor'
import { Switch } from '../ui/controls/switch'
import { Sheet } from '../ui/layout/sheet'
import { useTheme } from '../ui/theme'

type SectionDraft = {
  name: string
  kinds: BrowserSectionItemKind[]
  status: BrowserSectionStatusFilter
  filter?: BrowserSectionFilter
}

const emptyDraft = (): SectionDraft => ({
  name: '',
  kinds: ['local'],
  status: 'active',
  filter: undefined,
})

function toggleKind(
  kinds: readonly BrowserSectionItemKind[],
  kind: BrowserSectionItemKind,
): BrowserSectionItemKind[] {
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
  suggestions?: SectionFilterSuggestions<BrowserSectionFilterField>
  onChange: (next: SectionDraft) => void
  onSubmit: () => void
  onCancel: () => void
}) {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()
  const valid =
    draft.name.trim().length > 0 &&
    draft.kinds.length > 0 &&
    isSectionFilterDraftValid(draft.filter, browserSectionFilterFieldDefs)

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
        placeholder={uiText('e.g. Work Remote')}
        value={draft.name}
        onChangeText={(name) => onChange({ ...draft, name })}
      />
      <View style={{ gap: 6 }}>
        <Text style={styles.muted}>{uiText('Included tab types')}</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {browserSectionItemKinds.map((kind) => {
            const selected = draft.kinds.includes(kind)
            const label = uiText(browserSectionItemKindLabels[kind])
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
        items={browserSectionStatusFilters.map((status) => ({
          id: status,
          name: uiText(browserSectionStatusFilterLabels[status]),
        }))}
        onChange={(value) => {
          if (browserSectionStatusFilters.includes(value as BrowserSectionStatusFilter)) {
            onChange({ ...draft, status: value as BrowserSectionStatusFilter })
          }
        }}
      />
      <SectionFilterEditor
        fields={browserSectionFilterFieldDefs}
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

export function BrowserSectionsSheet({
  onClose,
  suggestions,
}: {
  onClose: () => void
  suggestions?: SectionFilterSuggestions<BrowserSectionFilterField>
}) {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()
  const preferences = useMobilePreferences()
  const config = normalizeBrowserOverviewSections(preferences.browserOverviewSections)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editDraft, setEditDraft] = useState<SectionDraft>(emptyDraft)
  const [adding, setAdding] = useState(false)
  const [addDraft, setAddDraft] = useState<SectionDraft>(emptyDraft)

  const save = (next: BrowserOverviewSectionsConfig) => {
    updateMobilePreferences({ browserOverviewSections: next })
  }

  const isDefault = sameBrowserOverviewSections(config, defaultBrowserOverviewSections)
  const isByTypePreset = sameBrowserOverviewSections(
    { ...config, pinAllOnTop: defaultBrowserOverviewSections.pinAllOnTop },
    defaultBrowserOverviewSections,
  )
  const isByStatusPreset = sameBrowserOverviewSections(
    { ...config, pinAllOnTop: statusBrowserOverviewSections.pinAllOnTop },
    statusBrowserOverviewSections,
  )

  const describeSection = (section: BrowserOverviewSection) => {
    const kindsText =
      section.kinds.length === browserSectionItemKinds.length
        ? uiText('All tab types')
        : section.kinds.map((kind) => uiText(browserSectionItemKindLabels[kind])).join(', ')
    const parts = [kindsText]
    if (section.status !== 'all')
      parts.push(uiText(browserSectionStatusFilterLabels[section.status]))
    const filterSummary = summarizeSectionFilter(
      section.filter,
      browserSectionFilterFieldDefs,
      uiText,
    )
    if (filterSummary) parts.push(filterSummary)
    return parts.join(' · ')
  }

  return (
    <Sheet size="full" title={uiText('Organize sections')} onClose={onClose}>
      <View style={{ gap: 14 }}>
        <Text style={styles.muted}>
          {uiText(
            'Choose how Local, Remote, Thread, and Private tabs are grouped. Tabs appear in the first matching section, and empty sections stay hidden.',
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
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 12,
              paddingHorizontal: 14,
              paddingVertical: 10,
            }}
          >
            <Text style={[styles.text, { flex: 1 }]}>{uiText('Keep pinned items on top')}</Text>
            <Switch
              accessibilityLabel={uiText('Keep pinned items on top')}
              value={config.pinAllOnTop}
              onValueChange={(value) => save({ ...config, pinAllOnTop: value })}
            />
          </View>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 12,
              borderTopWidth: 1,
              borderTopColor: colors.border,
              paddingHorizontal: 14,
              paddingVertical: 10,
            }}
          >
            <Text style={[styles.text, { flex: 1 }]}>{uiText('Nested tabs')}</Text>
            <Switch
              accessibilityLabel={uiText('Nested tabs')}
              value={preferences.browserNestedTabsEnabled !== false}
              onValueChange={(value) =>
                updateMobilePreferences({ browserNestedTabsEnabled: value })
              }
            />
          </View>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 12,
              borderTopWidth: 1,
              borderTopColor: colors.border,
              paddingHorizontal: 14,
              paddingVertical: 10,
            }}
          >
            <Text style={[styles.text, { flex: 1 }]}>{uiText('Tab groups')}</Text>
            <Switch
              accessibilityLabel={uiText('Tab groups')}
              value={preferences.browserTabGroupsEnabled !== false}
              onValueChange={(value) => updateMobilePreferences({ browserTabGroupsEnabled: value })}
            />
          </View>
        </View>

        <View style={{ flexDirection: 'row', gap: 8 }}>
          <View style={{ flex: 1 }}>
            <Action
              secondary={!isByTypePreset}
              label={uiText('By type')}
              onPress={() => {
                setEditingId(null)
                save(applyBrowserOverviewPreset(config, 'by-type'))
              }}
            />
          </View>
          <View style={{ flex: 1 }}>
            <Action
              secondary={!isByStatusPreset}
              label={uiText('By status')}
              onPress={() => {
                setEditingId(null)
                save(applyBrowserOverviewPreset(config, 'by-status'))
              }}
            />
          </View>
        </View>

        <View style={{ gap: 8 }}>
          {config.sections.map((section, index) => {
            const label = uiText(section.name)
            const editing = editingId === section.id
            return (
              <View
                key={section.id}
                style={{
                  gap: 10,
                  borderRadius: 12,
                  borderWidth: 1,
                  borderColor: colors.border,
                  paddingHorizontal: 12,
                  paddingVertical: 10,
                  opacity: section.enabled ? 1 : 0.6,
                }}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <Switch
                    accessibilityLabel={uiText('Show {value0}', { value0: label })}
                    value={section.enabled}
                    onValueChange={(value) =>
                      save(updateBrowserOverviewSection(config, section.id, { enabled: value }))
                    }
                  />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text numberOfLines={1} style={[styles.text, { fontWeight: '600' }]}>
                      {label}
                    </Text>
                    <Text numberOfLines={2} style={styles.muted}>
                      {describeSection(section)}
                    </Text>
                  </View>
                </View>

                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={uiText('Move {value0} up', { value0: label })}
                    disabled={index === 0}
                    onPress={() => save(moveBrowserOverviewSection(config, section.id, -1))}
                    style={{
                      minHeight: 36,
                      minWidth: 36,
                      paddingHorizontal: 10,
                      borderRadius: 8,
                      borderWidth: 1,
                      borderColor: colors.border,
                      alignItems: 'center',
                      justifyContent: 'center',
                      opacity: index === 0 ? 0.35 : 1,
                    }}
                  >
                    <Icon name="moveUp" size={14} color={colors.text} />
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={uiText('Move {value0} down', { value0: label })}
                    disabled={index === config.sections.length - 1}
                    onPress={() => save(moveBrowserOverviewSection(config, section.id, 1))}
                    style={{
                      minHeight: 36,
                      minWidth: 36,
                      paddingHorizontal: 10,
                      borderRadius: 8,
                      borderWidth: 1,
                      borderColor: colors.border,
                      alignItems: 'center',
                      justifyContent: 'center',
                      opacity: index === config.sections.length - 1 ? 0.35 : 1,
                    }}
                  >
                    <Icon name="moveDown" size={14} color={colors.text} />
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={uiText('Edit {value0}', { value0: label })}
                    onPress={() => {
                      if (editing) {
                        setEditingId(null)
                      } else {
                        setAdding(false)
                        setEditingId(section.id)
                        setEditDraft({
                          name: section.name,
                          kinds: [...section.kinds],
                          status: section.status,
                          filter: cloneSectionFilter(section.filter),
                        })
                      }
                    }}
                    style={{
                      minHeight: 36,
                      paddingHorizontal: 10,
                      borderRadius: 8,
                      borderWidth: 1,
                      borderColor: colors.border,
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 6,
                    }}
                  >
                    <Icon name="edit" size={14} color={colors.text} />
                    <Text style={styles.caption}>{uiText('Edit')}</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={uiText('Remove {value0}', { value0: label })}
                    disabled={config.sections.length <= 1}
                    onPress={() => {
                      if (editing) setEditingId(null)
                      save(removeBrowserOverviewSection(config, section.id))
                    }}
                    style={{
                      minHeight: 36,
                      minWidth: 36,
                      paddingHorizontal: 10,
                      borderRadius: 8,
                      borderWidth: 1,
                      borderColor: colors.border,
                      alignItems: 'center',
                      justifyContent: 'center',
                      opacity: config.sections.length <= 1 ? 0.35 : 1,
                    }}
                  >
                    <Icon name="trash" size={14} color={colors.text} />
                  </Pressable>
                </View>

                {editing && (
                  <SectionDraftEditor
                    draft={editDraft}
                    nameLabel={uiText('Edit section name')}
                    submitLabel={uiText('Save changes')}
                    suggestions={suggestions}
                    onChange={setEditDraft}
                    onSubmit={() => {
                      save(
                        updateBrowserOverviewSection(config, section.id, {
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
                )}
              </View>
            )
          })}
        </View>

        {adding ? (
          <SectionDraftEditor
            draft={addDraft}
            nameLabel={uiText('New section name')}
            submitLabel={uiText('Add section')}
            suggestions={suggestions}
            onChange={setAddDraft}
            onSubmit={() => {
              const next = addBrowserOverviewSection(config, {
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

        <View style={{ flexDirection: 'row', gap: 8 }}>
          <View style={{ flex: 1 }}>
            <Action
              secondary
              disabled={isDefault}
              label={uiText('Reset to defaults')}
              onPress={() => {
                setEditingId(null)
                setAdding(false)
                save(cloneBrowserOverviewSections(defaultBrowserOverviewSections))
              }}
            />
          </View>
          <View style={{ flex: 1 }}>
            <Action label={uiText('Done')} onPress={onClose} />
          </View>
        </View>
      </View>
    </Sheet>
  )
}
