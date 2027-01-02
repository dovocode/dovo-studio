import { useState } from 'react'
import { Pressable, View } from 'react-native'
import {
  addPullOverviewSection,
  applyPullOverviewPreset,
  clonePullOverviewSections,
  cloneSectionFilter,
  defaultPullOverviewSections,
  isSectionFilterDraftValid,
  movePullOverviewSection,
  normalizePullOverviewSections,
  pullSectionFilterFieldDefs,
  pullSectionRoleLabels,
  pullSectionRoles,
  pullSectionStatusFilterLabels,
  pullSectionStatusFilters,
  removePullOverviewSection,
  rolePullOverviewSections,
  samePullOverviewSections,
  summarizeSectionFilter,
  updatePullOverviewSection,
  type PullOverviewSection,
  type PullOverviewSectionsConfig,
  type PullSectionFilter,
  type PullSectionFilterField,
  type PullSectionRole,
  type PullSectionStatusFilter,
  type SectionFilterSuggestions,
} from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  updateMobilePreferences,
  useMobilePreferences,
} from '../../../runtime/preferences/app-preferences'
import { Text } from '../../../ui/content/text'
import { Action } from '../../../ui/controls/action'
import { Choice } from '../../../ui/controls/choice'
import { Field } from '../../../ui/controls/field'
import { Icon } from '../../../ui/controls/icon'
import { SectionFilterEditor } from '../../../ui/controls/section-filter-editor'
import { Switch } from '../../../ui/controls/switch'
import { Sheet } from '../../../ui/layout/sheet'
import { useTheme } from '../../../ui/theme'

type SectionDraft = {
  name: string
  roles: PullSectionRole[]
  status: PullSectionStatusFilter
  filter?: PullSectionFilter
}

const emptyDraft = (): SectionDraft => ({
  name: '',
  roles: [...pullSectionRoles],
  status: 'open',
  filter: undefined,
})

function toggleRole(roles: readonly PullSectionRole[], role: PullSectionRole): PullSectionRole[] {
  return roles.includes(role) ? roles.filter((entry) => entry !== role) : [...roles, role]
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
  suggestions?: SectionFilterSuggestions<PullSectionFilterField>
  onChange: (next: SectionDraft) => void
  onSubmit: () => void
  onCancel: () => void
}) {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()
  const valid =
    draft.name.trim().length > 0 &&
    draft.roles.length > 0 &&
    isSectionFilterDraftValid(draft.filter, pullSectionFilterFieldDefs)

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
        placeholder={uiText('e.g. My Ready PRs')}
        value={draft.name}
        onChangeText={(name) => onChange({ ...draft, name })}
      />
      <View style={{ gap: 6 }}>
        <Text style={styles.muted}>{uiText('Included PR relationships')}</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {pullSectionRoles.map((role) => {
            const selected = draft.roles.includes(role)
            const label = uiText(pullSectionRoleLabels[role])
            return (
              <Pressable
                key={role}
                accessibilityRole="button"
                accessibilityLabel={`${nameLabel}: ${label}`}
                accessibilityState={{ selected }}
                onPress={() => onChange({ ...draft, roles: toggleRole(draft.roles, role) })}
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
        items={pullSectionStatusFilters.map((status) => ({
          id: status,
          name: uiText(pullSectionStatusFilterLabels[status]),
        }))}
        onChange={(value) => {
          if (pullSectionStatusFilters.includes(value as PullSectionStatusFilter)) {
            onChange({ ...draft, status: value as PullSectionStatusFilter })
          }
        }}
      />
      <SectionFilterEditor
        fields={pullSectionFilterFieldDefs}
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

export function PullSectionsSheet({
  onClose,
  suggestions,
}: {
  onClose: () => void
  suggestions?: SectionFilterSuggestions<PullSectionFilterField>
}) {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()
  const preferences = useMobilePreferences()
  const config = normalizePullOverviewSections(preferences.pullOverviewSections)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editDraft, setEditDraft] = useState<SectionDraft>(emptyDraft)
  const [adding, setAdding] = useState(false)
  const [addDraft, setAddDraft] = useState<SectionDraft>(emptyDraft)

  const save = (next: PullOverviewSectionsConfig) => {
    updateMobilePreferences({ pullOverviewSections: next })
  }

  const isDefault = samePullOverviewSections(config, defaultPullOverviewSections)
  const isByStatusPreset = samePullOverviewSections(
    { ...config, pinAllOnTop: defaultPullOverviewSections.pinAllOnTop },
    defaultPullOverviewSections,
  )
  const isByRolePreset = samePullOverviewSections(
    { ...config, pinAllOnTop: rolePullOverviewSections.pinAllOnTop },
    rolePullOverviewSections,
  )

  const describeSection = (section: PullOverviewSection) => {
    const rolesText =
      section.roles.length === pullSectionRoles.length
        ? uiText('All PRs')
        : section.roles.map((role) => uiText(pullSectionRoleLabels[role])).join(', ')
    const parts = [rolesText]
    if (section.status !== 'any') parts.push(uiText(pullSectionStatusFilterLabels[section.status]))
    const filterSummary = summarizeSectionFilter(section.filter, pullSectionFilterFieldDefs, uiText)
    if (filterSummary) parts.push(filterSummary)
    return parts.join(' · ')
  }

  return (
    <Sheet size="full" title={uiText('Organize sections')} onClose={onClose}>
      <View style={{ gap: 14 }}>
        <Text style={styles.muted}>
          {uiText(
            'Choose how pull requests are grouped in the overview. Each PR appears in the first matching section, and empty sections stay hidden.',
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
              secondary={!isByStatusPreset}
              label={uiText('By status')}
              onPress={() => {
                setEditingId(null)
                save(applyPullOverviewPreset(config, 'by-status'))
              }}
            />
          </View>
          <View style={{ flex: 1 }}>
            <Action
              secondary={!isByRolePreset}
              label={uiText('By role')}
              onPress={() => {
                setEditingId(null)
                save(applyPullOverviewPreset(config, 'by-role'))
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
                      save(updatePullOverviewSection(config, section.id, { enabled: value }))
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
                    onPress={() => save(movePullOverviewSection(config, section.id, -1))}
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
                    onPress={() => save(movePullOverviewSection(config, section.id, 1))}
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
                          roles: [...section.roles],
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
                      save(removePullOverviewSection(config, section.id))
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
                        updatePullOverviewSection(config, section.id, {
                          name: editDraft.name,
                          roles: editDraft.roles,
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
              const next = addPullOverviewSection(config, {
                name: addDraft.name,
                roles: addDraft.roles,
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
                save(clonePullOverviewSections(defaultPullOverviewSections))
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
