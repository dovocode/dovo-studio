import { useState } from 'react'
import { Pressable, View } from 'react-native'
import {
  addThreadOverviewSection,
  applyThreadOverviewPreset,
  cloneSectionFilter,
  cloneThreadOverviewSections,
  defaultThreadOverviewSections,
  deriveLegacyThreadSectionOrder,
  isSectionFilterDraftValid,
  moveThreadOverviewSection,
  removeThreadOverviewSection,
  resolveThreadOverviewSections,
  sameThreadOverviewSections,
  statusThreadOverviewSections,
  summarizeSectionFilter,
  threadSectionFilterFieldDefs,
  threadSectionItemKindLabels,
  threadSectionItemKinds,
  threadSectionStatusFilterLabels,
  threadSectionStatusFilters,
  updateThreadOverviewSection,
  type SectionFilterSuggestions,
  type ThreadOverviewSection,
  type ThreadOverviewSectionsConfig,
  type ThreadSectionFilter,
  type ThreadSectionFilterField,
  type ThreadSectionItemKind,
  type ThreadSectionStatusFilter,
} from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  updateMobilePreferences,
  useMobilePreferences,
} from '../../runtime/preferences/app-preferences'
import { Text } from '../../ui/content/text'
import { Action } from '../../ui/controls/action'
import { Choice } from '../../ui/controls/choice'
import { Field } from '../../ui/controls/field'
import { Icon } from '../../ui/controls/icon'
import { SectionFilterEditor } from '../../ui/controls/section-filter-editor'
import { Switch } from '../../ui/controls/switch'
import { Sheet } from '../../ui/layout/sheet'
import { useTheme } from '../../ui/theme'

type SectionDraft = {
  name: string
  kinds: ThreadSectionItemKind[]
  status: ThreadSectionStatusFilter
  filter?: ThreadSectionFilter
}

const emptyDraft = (): SectionDraft => ({
  name: '',
  kinds: ['thread'],
  status: 'all',
  filter: undefined,
})

function toggleKind(
  kinds: readonly ThreadSectionItemKind[],
  kind: ThreadSectionItemKind,
): ThreadSectionItemKind[] {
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
  suggestions?: SectionFilterSuggestions<ThreadSectionFilterField>
  onChange: (next: SectionDraft) => void
  onSubmit: () => void
  onCancel: () => void
}) {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()
  const valid =
    draft.name.trim().length > 0 &&
    draft.kinds.length > 0 &&
    isSectionFilterDraftValid(draft.filter, threadSectionFilterFieldDefs)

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
        placeholder={uiText('e.g. Active Directors')}
        value={draft.name}
        onChangeText={(name) => onChange({ ...draft, name })}
      />
      <View style={{ gap: 6 }}>
        <Text style={styles.muted}>{uiText('Included item types')}</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {threadSectionItemKinds.map((kind) => {
            const selected = draft.kinds.includes(kind)
            const label = uiText(threadSectionItemKindLabels[kind])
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
        items={threadSectionStatusFilters.map((status) => ({
          id: status,
          name: uiText(threadSectionStatusFilterLabels[status]),
        }))}
        onChange={(value) => {
          if (threadSectionStatusFilters.includes(value as ThreadSectionStatusFilter)) {
            onChange({ ...draft, status: value as ThreadSectionStatusFilter })
          }
        }}
      />
      <SectionFilterEditor
        fields={threadSectionFilterFieldDefs}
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

export function SectionOrderSheet({
  onClose,
  suggestions,
}: {
  onClose: () => void
  suggestions?: SectionFilterSuggestions<ThreadSectionFilterField>
}) {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()
  const preferences = useMobilePreferences()
  const config = resolveThreadOverviewSections(
    preferences.threadOverviewSections,
    preferences.threadSectionOrder,
  )
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editDraft, setEditDraft] = useState<SectionDraft>(emptyDraft)
  const [adding, setAdding] = useState(false)
  const [addDraft, setAddDraft] = useState<SectionDraft>(emptyDraft)

  const save = (next: ThreadOverviewSectionsConfig) => {
    updateMobilePreferences({
      threadOverviewSections: next,
      threadSectionOrder: deriveLegacyThreadSectionOrder(next),
    })
  }
  const isDefault = sameThreadOverviewSections(config, defaultThreadOverviewSections)
  const isByTypePreset = sameThreadOverviewSections(
    { ...config, pinAllOnTop: defaultThreadOverviewSections.pinAllOnTop },
    defaultThreadOverviewSections,
  )
  const isByStatusPreset = sameThreadOverviewSections(
    { ...config, pinAllOnTop: statusThreadOverviewSections.pinAllOnTop },
    statusThreadOverviewSections,
  )

  const displayName = (section: ThreadOverviewSection) =>
    section.id === 'needs-input' && section.name === 'Needs input'
      ? uiText('Needs you')
      : uiText(section.name)

  const describeSection = (section: ThreadOverviewSection) => {
    const kindsText =
      section.kinds.length === threadSectionItemKinds.length
        ? uiText('All types')
        : section.kinds.map((kind) => uiText(threadSectionItemKindLabels[kind])).join(', ')
    const parts = [kindsText]
    if (section.status !== 'all')
      parts.push(uiText(threadSectionStatusFilterLabels[section.status]))
    const filterSummary = summarizeSectionFilter(
      section.filter,
      threadSectionFilterFieldDefs,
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
            'Choose how Directors and Threads are grouped. Items appear in the first matching section, empty sections stay hidden, and project grouping uses Open’s position.',
          )}
        </Text>

        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 12,
            borderRadius: 12,
            borderWidth: 1,
            borderColor: colors.border,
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

        <View style={{ flexDirection: 'row', gap: 8 }}>
          <View style={{ flex: 1 }}>
            <Action
              secondary={!isByTypePreset}
              label={uiText('By type')}
              onPress={() => {
                setEditingId(null)
                save(applyThreadOverviewPreset(config, 'by-type'))
              }}
            />
          </View>
          <View style={{ flex: 1 }}>
            <Action
              secondary={!isByStatusPreset}
              label={uiText('By status')}
              onPress={() => {
                setEditingId(null)
                save(applyThreadOverviewPreset(config, 'by-status'))
              }}
            />
          </View>
        </View>

        <View style={{ gap: 8 }}>
          {config.sections.map((section, index) => {
            const label = displayName(section)
            return (
              <View
                key={section.id}
                testID={`Thread section ${section.id}`}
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
                        updateThreadOverviewSection(config, section.id, {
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
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 10,
                        paddingHorizontal: 6,
                      }}
                    >
                      <View style={{ flex: 1, gap: 2 }}>
                        <Text style={styles.text}>{label}</Text>
                        <Text style={styles.muted}>{describeSection(section)}</Text>
                      </View>
                      <Switch
                        accessibilityLabel={uiText('Show {name} section', { name: label })}
                        value={section.enabled}
                        onValueChange={(enabled) =>
                          save(updateThreadOverviewSection(config, section.id, { enabled }))
                        }
                      />
                    </View>
                    <View
                      style={{
                        flexDirection: 'row',
                        justifyContent: 'flex-end',
                        gap: 4,
                        paddingHorizontal: 4,
                      }}
                    >
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={uiText('Move {name} up', { name: label })}
                        disabled={index === 0}
                        onPress={() => save(moveThreadOverviewSection(config, section.id, -1))}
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
                        accessibilityLabel={uiText('Move {name} down', { name: label })}
                        disabled={index === config.sections.length - 1}
                        onPress={() => save(moveThreadOverviewSection(config, section.id, 1))}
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
                        accessibilityLabel={uiText('Edit {name} section', { name: label })}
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
                        accessibilityLabel={uiText('Remove {name} section', { name: label })}
                        disabled={config.sections.length <= 1}
                        onPress={() => save(removeThreadOverviewSection(config, section.id))}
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
              const next = addThreadOverviewSection(config, {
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
            label={uiText('Add section')}
            onPress={() => {
              setEditingId(null)
              setAddDraft(emptyDraft())
              setAdding(true)
            }}
          />
        )}

        <Action
          secondary
          disabled={isDefault}
          label={uiText('Reset to defaults')}
          onPress={() => {
            setEditingId(null)
            setAdding(false)
            save(cloneThreadOverviewSections(defaultThreadOverviewSections))
          }}
        />
      </View>
    </Sheet>
  )
}
