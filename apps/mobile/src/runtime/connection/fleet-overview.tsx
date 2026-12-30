import { InterfaceText, useInterfaceText } from '@dovo/studio-core/interface-language'
import { ConnectionProgress } from './connection-progress'
import { RuntimeIcon } from '../../ui/content/runtime-icon'
import { useRef } from 'react'
import { runtimeComputerName } from '@dovo/protocol'
import { useApplicationState } from '../state/application-state'
import { Pressable, View } from 'react-native'
import { AppScrollView as ScrollView } from '../../ui/layout/scroll'
import { Text } from '../../ui/content/text'
import { aggregateRuntimeTasks, runtimeReachability, type RuntimeOverview } from '@dovo/protocol'
import { useNavigation } from '../../shell/navigation'
import { useTheme } from '../../ui/theme'
import { Icon } from '../../ui/controls/icon'
import { Sheet, type SheetHandle, useSheetNavigation } from '../../ui/layout/sheet'
import { formatDateTime } from '../../ui/content/format-date'
import { Action } from '../../ui/controls/action'
import { useConnectionTypes } from './connection-type'
type InterfaceTextLookup = ReturnType<typeof useInterfaceText>

function status(entry: RuntimeOverview, uiText: InterfaceTextLookup) {
  const reachability = runtimeReachability(entry)
  return reachability === 'online'
    ? uiText('Online')
    : reachability === 'offline'
      ? uiText('Offline')
      : uiText('Connecting…')
}
function activity(entry: RuntimeOverview, uiText: InterfaceTextLookup) {
  if (!entry.snapshot)
    return entry.error ? uiText('Activity unavailable') : uiText('Loading activity…')
  const tasks = aggregateRuntimeTasks([entry])
  const needsYou = tasks.filter((item) => item.needsInput).length
  const working = tasks.filter((item) => item.task.status === 'running').length
  return [
    needsYou === 1
      ? uiText('1 needs you')
      : needsYou
        ? uiText('{count} need you', { count: needsYou })
        : '',
    !working
      ? ''
      : entry.connected
        ? uiText('{value0} working', { value0: working })
        : uiText('{value0} last seen working', { value0: working }),
    !needsYou && !working ? uiText('{value0} active', { value0: tasks.length }) : '',
    entry.pulls?.needsAttention
      ? uiText('{value0} PRs need action', { value0: entry.pulls.needsAttention })
      : '',
  ]
    .filter(Boolean)
    .join(' · ')
}
export function FleetOverview({
  entries,
  onSelectSource,
  compact = false,
  source = 'all',
}: {
  entries: RuntimeOverview[]
  onSelectSource: (id: string) => void
  compact?: boolean
  source?: string
}) {
  const uiText = useInterfaceText()

  const { colors, styles } = useTheme()
  const connectionType = useConnectionTypes()

  const { navigate } = useNavigation()
  const sheet = useRef<SheetHandle>(null)
  const leaveParentSheet = useSheetNavigation()
  const [viewportWidth, setViewportWidth] = useApplicationState(0)
  const [selected, setSelected] = useApplicationState('')
  const [open, setOpen] = useApplicationState(false)
  const detail = entries.find((entry) => entry.profile.id === selected)
  const sourceEntry =
    source === 'all'
      ? entries.length === 1
        ? entries[0]
        : undefined
      : entries.find((entry) => entry.profile.id === source)
  const compactSummary = sourceEntry
    ? [
        runtimeComputerName(sourceEntry),
        status(sourceEntry, uiText),
        connectionType(sourceEntry.profile.connection, sourceEntry.connected)?.name,
      ]
        .filter(Boolean)
        .join(' · ')
    : uiText('{value0} computers · {value1} online', {
        value0: entries.length,
        value1: entries.filter((entry) => entry.connected).length,
      })
  if (!entries.length) return null
  const summary = (entry: RuntimeOverview, compact: boolean) => (
    <Pressable
      key={entry.profile.id}
      testID={`Runtime summary ${entry.profile.id}`}
      accessibilityRole="button"
      accessibilityLabel={[
        runtimeComputerName(entry),
        status(entry, uiText),
        connectionType(entry.profile.connection, entry.connected)?.label,
        activity(entry, uiText),
      ]
        .filter(Boolean)
        .join(', ')}
      accessibilityHint={uiText('Show computer activity and connection details.')}
      onPress={() => setSelected(entry.profile.id)}
      style={({ pressed }) => ({
        width: compact ? undefined : Math.min(248, viewportWidth || 248),
        minHeight: compact ? 44 : 76,
        justifyContent: 'center',
        gap: 4,
        paddingHorizontal: 12,
        paddingVertical: compact ? 8 : 10,
        borderRadius: 12,
        backgroundColor: pressed ? colors.selection : colors.surface,
      })}
    >
      <View
        style={[
          styles.row,
          {
            flexWrap: 'nowrap',
            gap: 6,
          },
        ]}
      >
        <RuntimeIcon
          icon={entry.snapshot?.runtimeIcon}
          size={15}
          color={entry.connected ? colors.accent : colors.muted}
        />
        <Text
          numberOfLines={1}
          style={[
            styles.muted,
            {
              flex: 1,
              color: colors.text,
            },
          ]}
        >
          {runtimeComputerName(entry)}
        </Text>
        <Text
          style={[
            styles.muted,
            {
              fontSize: 12,
            },
          ]}
        >
          {status(entry, uiText)}
        </Text>
        <Icon name="next" size={11} color={colors.muted} />
      </View>
      {entry.connected && (
        <Text style={[styles.muted, { fontSize: 12 }]}>
          {connectionType(entry.profile.connection, entry.connected)?.label}
        </Text>
      )}
      {!compact && (
        <Text
          numberOfLines={2}
          style={[
            styles.muted,
            {
              fontSize: 12,
            },
          ]}
        >
          {activity(entry, uiText)}
        </Text>
      )}
    </Pressable>
  )
  return (
    <View onLayout={(event) => setViewportWidth(Math.floor(event.nativeEvent.layout.width))}>
      {compact ? (
        <Pressable
          testID="Device overview"
          accessibilityRole="button"
          accessibilityLabel={uiText('Computer overview')}
          accessibilityValue={{
            text: compactSummary,
          }}
          accessibilityHint={uiText('Show activity across your computers.')}
          onPress={() => setOpen(true)}
          style={({ pressed }) => [
            styles.row,
            {
              minHeight: 44,
              flexWrap: 'nowrap',
              borderRadius: 8,
              backgroundColor: pressed ? colors.selection : 'transparent',
            },
          ]}
        >
          <RuntimeIcon icon={sourceEntry?.snapshot?.runtimeIcon} size={14} color={colors.muted} />
          <Text
            numberOfLines={2}
            style={[
              styles.muted,
              {
                flex: 1,
              },
            ]}
          >
            {compactSummary}
          </Text>
          <Icon name="next" size={11} color={colors.muted} />
        </Pressable>
      ) : entries.length === 1 ? (
        summary(entries[0], true)
      ) : (
        <ScrollView
          horizontal
          contentContainerStyle={{
            gap: 8,
          }}
        >
          {entries.map((entry) => summary(entry, false))}
        </ScrollView>
      )}
      {(open || detail) && (
        <Sheet
          ref={sheet}
          title={(detail ? runtimeComputerName(detail) : undefined) ?? uiText('Your computers')}
          onClose={() => {
            setOpen(false)
            setSelected('')
          }}
        >
          {!detail && (
            <Action
              label={uiText('Show all computers')}
              secondary
              onPress={() => {
                onSelectSource('all')
                setOpen(false)
              }}
            />
          )}
          {!detail ? (
            entries.map((entry) => (
              <Pressable
                key={entry.profile.id}
                testID={`Runtime summary ${entry.profile.id}`}
                accessibilityRole="button"
                accessibilityLabel={[
                  runtimeComputerName(entry),
                  status(entry, uiText),
                  connectionType(entry.profile.connection, entry.connected)?.label,
                  activity(entry, uiText),
                ]
                  .filter(Boolean)
                  .join(', ')}
                onPress={() => setSelected(entry.profile.id)}
                style={({ pressed }) => [
                  styles.listItem,
                  styles.row,
                  {
                    minHeight: 64,
                    flexWrap: 'nowrap',
                    borderRadius: 8,
                    backgroundColor: pressed ? colors.selection : 'transparent',
                  },
                ]}
              >
                <RuntimeIcon
                  icon={entry.snapshot?.runtimeIcon}
                  size={20}
                  color={entry.connected ? colors.accent : colors.muted}
                />
                <View
                  style={{
                    flex: 1,
                    minWidth: 0,
                    gap: 3,
                  }}
                >
                  <Text style={styles.text}>{runtimeComputerName(entry)}</Text>
                  <Text style={styles.muted}>
                    {[
                      status(entry, uiText),
                      connectionType(entry.profile.connection, entry.connected)?.name,
                      activity(entry, uiText),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                </View>
                <Icon name="next" size={12} color={colors.muted} />
              </Pressable>
            ))
          ) : (
            <View
              style={{
                gap: 12,
              }}
              testID="Runtime details"
            >
              {compact && (
                <Action label={uiText('All computers')} secondary onPress={() => setSelected('')} />
              )}
              <View
                style={[
                  styles.row,
                  {
                    flexWrap: 'nowrap',
                  },
                ]}
              >
                <RuntimeIcon
                  icon={detail.snapshot?.runtimeIcon}
                  size={22}
                  color={detail.connected ? colors.accent : colors.muted}
                />
                <Text style={styles.text}>{status(detail, uiText)}</Text>
              </View>
              <Text style={styles.text}>{activity(detail, uiText)}</Text>
              {!detail.connected && detail.snapshot && (
                <Text style={styles.muted}>
                  <InterfaceText>{'Showing saved activity'}</InterfaceText>
                </Text>
              )}
              {!!detail.lastSeen && !detail.connected && (
                <Text style={styles.muted}>
                  <InterfaceText values={{ value0: formatDateTime(detail.lastSeen) }}>
                    {'Last connected {value0}'}
                  </InterfaceText>
                </Text>
              )}
              {!detail.connected && (
                <Text selectable style={styles.muted}>
                  {detail.profile.connection.address}
                </Text>
              )}
              <ConnectionProgress entry={detail} />
              {!!detail.error && <Text style={styles.error}>{detail.error}</Text>}
              <View style={styles.separator} />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={uiText('Open pull requests')}
                onPress={() =>
                  sheet.current?.dismiss(() => leaveParentSheet(() => navigate('pulls')))
                }
                style={[
                  styles.row,
                  {
                    minHeight: 48,
                    flexWrap: 'nowrap',
                  },
                ]}
              >
                <Icon name="pulls" size={18} color={colors.accent} />
                <Text
                  style={[
                    styles.text,
                    {
                      flex: 1,
                    },
                  ]}
                >
                  {detail.pulls
                    ? uiText('{value0} PRs need action · {value1} open{value2}', {
                        value0: detail.pulls.needsAttention,
                        value1: detail.pulls.total,
                        value2: detail.pulls.partial ? '+' : '',
                      })
                    : uiText('Pull requests')}
                </Text>
                <Icon name="next" size={13} color={colors.muted} />
              </Pressable>
              {!!detail.pullError && (
                <Text style={styles.muted}>
                  <InterfaceText>{'PR summary could not refresh'}</InterfaceText>
                </Text>
              )}
              {detail.pulls?.partial && (
                <Text style={styles.muted}>
                  <InterfaceText>{'Partial results · open PRs to load more'}</InterfaceText>
                </Text>
              )}
              <View style={styles.separator} />
              <Action
                label={uiText('View threads on this computer')}
                secondary
                onPress={() => {
                  onSelectSource(detail.profile.id)
                  setSelected('')
                  setOpen(false)
                }}
              />
              <Action
                label={uiText('Manage computers')}
                secondary
                onPress={() =>
                  sheet.current?.dismiss(() => leaveParentSheet(() => navigate('settings')))
                }
              />
            </View>
          )}
        </Sheet>
      )}
    </View>
  )
}
