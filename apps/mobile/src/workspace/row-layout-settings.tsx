import { useMemo, useState } from 'react'
import { Pressable, View } from 'react-native'
import { GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler'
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
  type BrowserProfile,
  workspaceRowKindLabels,
  workspaceRowKinds,
  workspaceRowLineLabels,
  workspaceRowLines,
  workspaceRowStatusFormats,
  workspaceRowStatusFormatLabels,
  workspaceRowSupportsIconOnly,
  type WorkspaceRowField,
  type WorkspaceRowItem,
  type WorkspaceRowKind,
  type WorkspaceRowLayout,
} from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useBrowserWorkspace } from '../browser/browser-workspace'
import { useBrowserTabProfiles } from '../browser/use-browser-tab-profiles'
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
import { SettingsSwitchRow, SettingsRow } from '../screens/settings-group'
import { Text } from '../ui/content/text'
import { Icon, type IconName } from '../ui/controls/icon'
import { WorkspaceRowContent, type WorkspaceRowValues } from './row-content'
import { useWorkspaceRowFieldDrag, WorkspaceRowFields } from './row-layout-fields'
import { WebsiteProfileIcon } from './website-row-values'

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
      <SettingsRow
        title={uiText('Customize workspace rows')}
        icon="tune"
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
  profile,
}: {
  initialKind: WorkspaceRowKind
  onClose: () => void
  profile?: (tab: WorkspaceRowPreviewTab) => Pick<BrowserProfile, 'name' | 'emoji'> | undefined
}) {
  const uiText = useInterfaceText()
  const { colors, styles } = useSettingsTheme()
  const { workspaceRowLayouts } = useMobilePreferences()
  const { overviews } = useRuntime()
  const { state } = useBrowserWorkspace()
  const [kind, setKind] = useState(initialKind)
  const tabProfile = useBrowserTabProfiles(state.tabs, kind === 'website' && !profile)
  const [previewMode, setPreviewMode] = useState<'workspace' | 'examples' | 'multi'>('workspace')
  const [shuffleSeed, setShuffleSeed] = useState(0)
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
  const fieldDrag = useWorkspaceRowFieldDrag(layout, (value, item) => {
    update(value)
    setSelected(item)
  })
  const spacer = addWorkspaceRowSpacer(layout, line === 'hidden' ? 'top' : line)
  const samples = useMemo(() => {
    const raw =
      previewMode === 'examples' || previewMode === 'multi'
        ? workspaceRowExamples(kind).map((sample, idx) =>
            previewMode === 'multi'
              ? {
                  ...sample,
                  fields: {
                    ...sample.fields,
                    computer:
                      idx % 2 === 0 ? sample.fields.computer || 'Studio Mac' : 'Linux Devbox',
                  },
                }
              : sample,
          )
        : workspaceRowPreviews(kind, workspaceRowPreviewSources(overviews), {
            tabs: state.tabs,
            activeTabId: state.active,
            localComputer: uiText('This device'),
            now: Date.now(),
            formatTime: (timestamp) =>
              formatTime(new Date(timestamp), { hour: 'numeric', minute: '2-digit' }),
            providerName: (provider) => harnessNames[provider],
            profile: (tab) =>
              (profile ?? tabProfile)(tab) ?? {
                name: tab.profileId === 'device' ? uiText('This device') : tab.profileId,
              },
          })
    if (!shuffleSeed || raw.length < 2) return raw
    const offset = shuffleSeed % raw.length
    return [...raw.slice(offset), ...raw.slice(0, offset)]
  }, [
    kind,
    previewMode,
    shuffleSeed,
    overviews,
    state.tabs,
    state.active,
    uiText,
    profile,
    tabProfile,
  ])
  return (
    <SettingsSheet
      title={uiText('Customize workspace rows')}
      onClose={onClose}
      scrollViewProps={fieldDrag.scrollViewProps}
      wrapScrollView={(scroll) => (
        <GestureHandlerRootView style={{ flex: 1 }}>
          <GestureDetector gesture={fieldDrag.scrollGesture}>{scroll}</GestureDetector>
        </GestureHandlerRootView>
      )}
    >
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
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
          }}
        >
          <Text style={[styles.muted, { fontSize: 13 }]}>{uiText('Row preview')}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={uiText('Randomize')}
            hitSlop={10}
            onPress={() => setShuffleSeed((n) => n + 1)}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: 4,
              paddingHorizontal: 8,
              paddingVertical: 4,
              borderRadius: 8,
              backgroundColor: pressed ? colors.selection : 'transparent',
            })}
          >
            <Icon name="refresh" size={12} color={colors.accent} />
            <Text style={{ fontSize: 12, fontWeight: '600', color: colors.accent }}>
              {uiText('Randomize')}
            </Text>
          </Pressable>
        </View>
        <View style={{ flexDirection: 'row', gap: 6 }}>
          {(
            [
              ['workspace', uiText('My rows')],
              ['examples', uiText('One environment')],
              ['multi', uiText('Multiple environments')],
            ] as const
          ).map(([id, labelText]) => {
            const active = previewMode === id
            return (
              <Pressable
                key={id}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => setPreviewMode(id)}
                style={{
                  flex: 1,
                  minHeight: 44,
                  borderRadius: 999,
                  alignItems: 'center',
                  justifyContent: 'center',
                  paddingHorizontal: 8,
                  backgroundColor: active ? colors.selection : colors.surface,
                  borderWidth: 1,
                  borderColor: active ? colors.accent : colors.border,
                }}
              >
                <Text
                  numberOfLines={1}
                  style={{
                    fontSize: 12,
                    fontWeight: active ? '600' : '400',
                    color: active ? colors.text : colors.muted,
                  }}
                >
                  {labelText}
                </Text>
              </Pressable>
            )
          })}
        </View>
        <View style={{ borderRadius: 12, padding: 8, backgroundColor: colors.surface, gap: 4 }}>
          {!samples.length && (
            <Text style={styles.muted}>{uiText('No rows of this type yet.')}</Text>
          )}
          {samples.map(({ key, fields, statusTime, profileEmoji }, index) => {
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
                  : field === 'status' && kind === 'thread'
                    ? 'history'
                    : fieldIcons[field]
              values[field] = {
                text,
                time: field === 'status' ? statusTime : undefined,
                label:
                  field === 'subagents' && text
                    ? uiText('Running subagents, {value0}', { value0: text })
                    : undefined,
                icon:
                  field === 'profile' ? (
                    <WebsiteProfileIcon emoji={profileEmoji} color={colors.muted} />
                  ) : (
                    icon && <Icon name={icon} size={13} color={colors.muted} />
                  ),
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
      <Text style={styles.muted}>
        {uiText('Touch and hold a field to drag it, or tap to select it.')}
      </Text>
      <WorkspaceRowFields
        layout={layout}
        label={label}
        selected={selected}
        select={setSelected}
        controller={fieldDrag}
      />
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
            destructive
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
      {kind === 'thread' && (
        <Choice
          label={uiText('Status format')}
          value={layout.statusFormat ?? 'icon-label-time'}
          items={workspaceRowStatusFormats.map((id) => ({
            id,
            name: uiText(workspaceRowStatusFormatLabels[id]),
          }))}
          onChange={(value) => {
            const statusFormat = workspaceRowStatusFormats.find((format) => format === value)
            if (statusFormat) update({ ...layout, statusFormat })
          }}
        />
      )}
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
    </SettingsSheet>
  )
}
