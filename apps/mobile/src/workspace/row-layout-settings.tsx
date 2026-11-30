import { useMemo, useState } from 'react'
import { Pressable, View } from 'react-native'
import {
  addWorkspaceRowSpacer,
  canPlaceWorkspaceRowItem,
  isWorkspaceRowSpacer,
  moveWorkspaceRowItem,
  normalizeWorkspaceRowLayout,
  removeWorkspaceRowSpacer,
  stepWorkspaceRowItem,
  workspaceRowFields,
  workspaceRowExamples,
  workspaceRowPreviews,
  workspaceRowPreviewSources,
  type WorkspaceRowPreviewTab,
  workspaceRowKindLabels,
  workspaceRowKinds,
  workspaceRowLineLabels,
  workspaceRowLines,
  workspaceRowSupportsIconOnly,
  type WorkspaceRowField,
  type WorkspaceRowItem,
  type WorkspaceRowKind,
  type WorkspaceRowLayout,
} from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useBrowserWorkspace } from '../browser/browser-workspace'
import { useRuntime } from '../runtime/connection/context'
import { harnessNames } from '../tasks/creation/harness-choices'
import {
  formatTime,
  readMobilePreferences,
  updateMobilePreferences,
  useMobilePreferences,
} from '../runtime/preferences/app-preferences'
import { SettingsAction as Action, SettingsChoice as Choice } from '../screens/settings-controls'
import { SettingsSheet, useSettingsTheme } from '../screens/settings-theme'
import { SettingsSwitchRow } from '../screens/settings-group'
import { Text } from '../ui/content/text'
import { Icon, type IconName } from '../ui/controls/icon'
import { WorkspaceRowContent, type WorkspaceRowValues } from './row-content'

const fieldIcons: Partial<Record<WorkspaceRowField, IconName>> = {
  branch: 'changes',
  computer: 'device',
  provider: 'bot',
  terminals: 'terminal',
  subthreads: 'tasks',
  subagents: 'bot',
  pulls: 'pulls',
  issues: 'issues',
  time: 'history',
  site: 'web',
  url: 'external',
  profile: 'web',
  thread: 'chat',
  directory: 'folder',
  activity: 'info',
  children: 'terminal',
}
export function WorkspaceRowLayoutSettings() {
  const uiText = useInterfaceText()
  const { ready } = useMobilePreferences()
  const [open, setOpen] = useState(false)
  return (
    <>
      <Action
        secondary
        label={uiText('Customize workspace rows')}
        disabled={!ready}
        onPress={() => setOpen(true)}
      />
      {open && <WorkspaceRowLayoutSheet initialKind="thread" onClose={() => setOpen(false)} />}
    </>
  )
}

export function WorkspaceRowLayoutSheet({
  initialKind,
  onClose,
  profileName,
}: {
  initialKind: WorkspaceRowKind
  onClose: () => void
  profileName?: (tab: WorkspaceRowPreviewTab) => string | undefined
}) {
  const uiText = useInterfaceText()
  const { colors, styles } = useSettingsTheme()
  const { workspaceRowLayouts, browserProfiles } = useMobilePreferences()
  const { overviews } = useRuntime()
  const { state } = useBrowserWorkspace()
  const [kind, setKind] = useState(initialKind)
  const [previewMode, setPreviewMode] = useState('workspace')
  const [selected, setSelected] = useState<WorkspaceRowItem>('title')
  const layout = normalizeWorkspaceRowLayout(kind, workspaceRowLayouts[kind])
  const line = workspaceRowLines.find((line) => layout.lines[line].includes(selected)) ?? 'top'
  const label = (field: WorkspaceRowItem) =>
    isWorkspaceRowSpacer(field) ? uiText('Spacer') : uiText(workspaceRowFields[field].label)
  const update = (value: WorkspaceRowLayout | undefined) => {
    if (value !== layout)
      updateMobilePreferences({
        workspaceRowLayouts: { ...readMobilePreferences().workspaceRowLayouts, [kind]: value },
      })
  }
  const spacer = addWorkspaceRowSpacer(layout, line === 'hidden' ? 'top' : line)
  const samples = useMemo(() => {
    if (previewMode === 'examples') return workspaceRowExamples(kind)
    return workspaceRowPreviews(kind, workspaceRowPreviewSources(overviews), {
      tabs: state.tabs,
      activeTabId: state.active,
      localComputer: uiText('This device'),
      now: Date.now(),
      formatTime: (timestamp) =>
        formatTime(new Date(timestamp), { hour: 'numeric', minute: '2-digit' }),
      providerName: (provider) => harnessNames[provider],
      profileName: (tab) =>
        profileName?.(tab) ??
        (tab.kind === 'local'
          ? (browserProfiles?.find(({ id }) => id === tab.profileId)?.name ??
            (tab.profileId === 'device' ? uiText('This device') : tab.profileId))
          : tab.profileId),
    })
  }, [kind, previewMode, overviews, state.tabs, state.active, uiText, profileName, browserProfiles])
  return (
    <SettingsSheet title={uiText('Customize workspace rows')} onClose={onClose}>
      <Choice
        label={uiText('Row type')}
        value={kind}
        items={workspaceRowKinds.map((id) => ({
          id,
          name: uiText(workspaceRowKindLabels[id]),
        }))}
        onChange={(value) => {
          const next = workspaceRowKinds.find((kind) => kind === value)
          if (next) {
            setKind(next)
            setSelected('title')
          }
        }}
      />
      <View style={{ gap: 8 }}>
        <Choice
          label={uiText('Row preview')}
          value={previewMode}
          items={[
            { id: 'workspace', name: uiText('My rows') },
            { id: 'examples', name: uiText('Examples') },
          ]}
          onChange={setPreviewMode}
        />
        <View style={{ borderRadius: 12, padding: 8, backgroundColor: colors.surface, gap: 4 }}>
          {!samples.length && (
            <Text style={styles.muted}>{uiText('No rows of this type yet.')}</Text>
          )}
          {samples.map(({ key, fields }, index) => {
            const values: WorkspaceRowValues = {}
            for (const field of Object.keys(fields) as WorkspaceRowField[]) {
              const text = fields[field]
              if (!text && field !== 'icon') continue
              const icon =
                field === 'icon'
                  ? kind === 'website'
                    ? 'web'
                    : kind === 'terminal'
                      ? 'terminal'
                      : 'projects'
                  : fieldIcons[field]
              values[field] = {
                text,
                label:
                  field === 'subagents' && text
                    ? uiText('Running subagents, {value0}', { value0: text })
                    : undefined,
                icon: icon && <Icon name={icon} size={13} color={colors.muted} />,
              }
            }
            return (
              <View
                key={key}
                style={{
                  borderRadius: 8,
                  padding: 8,
                  backgroundColor: index === 0 ? colors.selection : undefined,
                }}
              >
                <WorkspaceRowContent layout={layout} values={values} />
              </View>
            )
          })}
        </View>
      </View>
      <Text style={styles.muted}>{uiText('Select a field to change its position.')}</Text>
      {workspaceRowLines.map((target) => (
        <View
          key={target}
          style={{
            borderWidth: 1,
            borderColor: colors.border,
            borderRadius: 10,
            padding: 8,
            gap: 6,
          }}
        >
          <Text style={styles.muted}>{uiText(workspaceRowLineLabels[target])}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {layout.lines[target].map((item) => (
              <Pressable
                key={item}
                accessibilityRole="button"
                accessibilityState={{ selected: selected === item }}
                accessibilityLabel={label(item)}
                onPress={() => setSelected(item)}
                style={{
                  minHeight: 44,
                  justifyContent: 'center',
                  paddingHorizontal: 10,
                  borderWidth: 1,
                  borderColor: selected === item ? colors.accent : colors.border,
                  backgroundColor: selected === item ? colors.selection : colors.surface,
                  borderRadius: 8,
                }}
              >
                <Text style={{ fontSize: 13, color: colors.text }}>{label(item)}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      ))}
      <View style={{ gap: 8 }}>
        <Text style={styles.text}>{label(selected)}</Text>
        <Choice
          label={uiText('Field position')}
          value={line}
          items={workspaceRowLines
            .filter((line) => canPlaceWorkspaceRowItem(selected, line))
            .map((id) => ({ id, name: uiText(workspaceRowLineLabels[id]) }))}
          onChange={(value) => {
            const target = workspaceRowLines.find((line) => line === value)
            if (target) update(moveWorkspaceRowItem(layout, selected, target))
          }}
        />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <Action
            secondary
            label={uiText('Move field earlier')}
            disabled={layout.lines[line].indexOf(selected) <= 0}
            onPress={() => update(stepWorkspaceRowItem(layout, line, selected, -1))}
          />
          <Action
            secondary
            label={uiText('Move field later')}
            disabled={layout.lines[line].indexOf(selected) >= layout.lines[line].length - 1}
            onPress={() => update(stepWorkspaceRowItem(layout, line, selected, 1))}
          />
        </View>
        {isWorkspaceRowSpacer(selected) ? (
          <Action
            secondary
            label={uiText('Remove spacer')}
            onPress={() => {
              update(removeWorkspaceRowSpacer(layout, line, selected))
              setSelected('title')
            }}
          />
        ) : (
          workspaceRowSupportsIconOnly(selected) && (
            <SettingsSwitchRow
              label={uiText('Icon only')}
              value={layout.iconOnly.includes(selected)}
              onValueChange={(value) =>
                update({
                  ...layout,
                  iconOnly: value
                    ? [...layout.iconOnly, selected]
                    : layout.iconOnly.filter((field) => field !== selected),
                })
              }
            />
          )
        )}
        <Action
          secondary
          label={uiText('Add spacer')}
          disabled={!spacer}
          onPress={() => {
            if (spacer) {
              update(spacer.layout)
              setSelected(spacer.spacer)
            }
          }}
        />
      </View>
      <Choice
        label={uiText('Title lines')}
        value={String(layout.titleLines)}
        items={[
          { id: '1', name: uiText('One line') },
          { id: '2', name: uiText('Two lines') },
        ]}
        onChange={(value) => update({ ...layout, titleLines: value === '2' ? 2 : 1 })}
      />
      <Choice
        label={uiText('Row height')}
        value={layout.height}
        items={[
          { id: 'fit', name: uiText('Fit each row') },
          { id: 'uniform', name: uiText('Same height') },
        ]}
        onChange={(value) => update({ ...layout, height: value === 'uniform' ? 'uniform' : 'fit' })}
      />
      <Action
        secondary
        label={uiText('Reset to default')}
        disabled={!workspaceRowLayouts[kind]}
        onPress={() => {
          update(undefined)
          setSelected('title')
        }}
      />
      <Action label={uiText('Done')} onPress={onClose} />
    </SettingsSheet>
  )
}
