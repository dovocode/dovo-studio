import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useMobilePreferences } from '../runtime/preferences/app-preferences'
import { Alert, Pressable, ScrollView, View, type DimensionValue } from 'react-native'
import { compareBotActivity, hasUnreadTaskActivity } from '@dovo/protocol'
import { Text } from '../ui/content/text'
import { useTheme } from '../ui/theme'
import type { TaskListRowData } from '../tasks/list/task-list-projection'
import { BotAvatar } from './bot-avatar'
import { Icon } from '../ui/controls/icon'
import { useTaskLifecycle } from '../tasks/detail/use-task-lifecycle'

export function BotStrip({
  entries,
  onOpen,
  onCreate,
  createDisabled = false,
}: {
  onCreate?: () => void
  createDisabled?: boolean
  entries: readonly TaskListRowData[]
  onOpen: (id: string, runtimeId: string) => void
}) {
  const uiText = useInterfaceText()

  const { colors, styles, highContrast } = useTheme()
  const { botLayout, botsInThreads } = useMobilePreferences()
  const rows = botLayout === 'rows'
  const horizontal = botLayout === 'horizontal'
  const width: DimensionValue | undefined = horizontal
    ? undefined
    : botLayout === 'grid-2'
      ? '50%'
      : botLayout === 'grid-3'
        ? '33.333333%'
        : botLayout === 'grid-4'
          ? '25%'
          : '100%'
  if (botsInThreads === false || (!entries.length && !onCreate)) return null
  const tiles = (
    <>
      {[...entries]
        .sort(
          (a, b) =>
            compareBotActivity(a.row.task, b.row.task) || a.row.key.localeCompare(b.row.key),
        )
        .map((entry) => (
          <BotTile
            key={entry.row.key}
            entry={entry}
            onOpen={onOpen}
            width={width}
            rows={rows}
            capsule={horizontal}
          />
        ))}
      {onCreate && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={uiText('New Bot')}
          accessibilityHint={uiText('Choose a computer and create a Bot.')}
          disabled={createDisabled}
          onPress={onCreate}
          hitSlop={horizontal ? { top: 6, bottom: 6 } : undefined}
          style={({ pressed }) =>
            horizontal
              ? {
                  flexDirection: 'row',
                  alignItems: 'center',
                  minHeight: 38,
                  paddingVertical: 4,
                  paddingHorizontal: 12,
                  gap: 6,
                  borderRadius: 999,
                  borderStyle: 'dashed',
                  borderWidth: highContrast ? 1 : 0.5,
                  borderColor: colors.border,
                  backgroundColor: 'transparent',
                  opacity: createDisabled ? 0.5 : pressed ? 0.7 : 1,
                }
              : {
                  width,
                  flexDirection: rows ? 'row' : 'column',
                  paddingHorizontal: rows ? 10 : 2,
                  gap: 10,
                  paddingVertical: 7,
                  borderRadius: 12,
                  alignItems: 'center',
                  opacity: createDisabled ? 0.5 : pressed ? 0.7 : 1,
                }
          }
        >
          {horizontal ? (
            <>
              <Icon name="add" size={16} color={colors.muted} />
              {!!entries.length && (
                <Text style={[styles.muted, { fontSize: 14, lineHeight: 19, fontWeight: '500' }]}>
                  {uiText('New Bot')}
                </Text>
              )}
            </>
          ) : (
            <>
              <View
                style={{
                  width: rows ? 44 : 64,
                  height: rows ? 44 : 64,
                  borderRadius: rows ? 22 : 32,
                  borderStyle: 'dashed',
                  borderWidth: 1,
                  borderColor: colors.border,
                  backgroundColor: colors.background,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Icon name="add" size={24} color={colors.muted} />
              </View>
              {!!entries.length && (
                <Text
                  style={[
                    styles.muted,
                    { fontSize: rows ? 15 : 13.5, lineHeight: 19, textAlign: 'center' },
                  ]}
                >
                  {uiText('New Bot')}
                </Text>
              )}
            </>
          )}
        </Pressable>
      )}
    </>
  )
  return (
    <View
      testID={`Bot layout ${botLayout}`}
      accessibilityLabel={uiText('Bots')}
      style={{
        gap: 6,
        paddingTop: 2,
        paddingBottom: horizontal ? 6 : 8,
        marginBottom: horizontal ? 2 : 4,
        ...(horizontal
          ? {}
          : {
              borderBottomWidth: highContrast ? 1 : 0.5,
              borderBottomColor: colors.border,
            }),
      }}
    >
      {horizontal ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 8, paddingBottom: 4, paddingHorizontal: 2 }}
        >
          {tiles}
        </ScrollView>
      ) : (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', rowGap: 6, paddingBottom: 6 }}>
          {tiles}
        </View>
      )}
    </View>
  )
}

function BotTile({
  entry: { row },
  onOpen,
  width,
  rows,
  capsule,
}: {
  entry: TaskListRowData
  width: DimensionValue | undefined
  rows: boolean
  capsule: boolean
  onOpen: (id: string, runtimeId: string) => void
}) {
  const uiText = useInterfaceText()

  const { colors, styles, highContrast } = useTheme()
  const lifecycle = useTaskLifecycle(row.task, row.runtimeId)
  const unread = hasUnreadTaskActivity(row.task)
  const attention = row.needsInput
    ? 'Needs input'
    : row.task.status === 'failed'
      ? 'Failed'
      : undefined
  const attentionColor = row.needsInput ? colors.warning : colors.error
  return (
    <View style={capsule ? undefined : { width, paddingHorizontal: 2 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${uiText('Open Bot {value0} on {value1}{value2}{value3}{value4}', {
          value0: row.task.title,
          value1: row.runtimeName,
          value2: unread ? ', new messages' : '',
          value3: row.task.pinned ? ', pinned' : '',
          value4: row.online ? '' : ', offline',
        })}${attention ? ` · ${uiText(attention)}` : ''}`}
        accessibilityHint={uiText('Touch and hold to pin or unpin this Bot.')}
        onPress={() => onOpen(row.task.id, row.runtimeId)}
        onLongPress={() =>
          Alert.alert(row.task.title, row.runtimeName, [
            {
              text: row.task.pinned ? uiText('Unpin Bot') : uiText('Pin Bot'),
              onPress: () => {
                if (row.online && !lifecycle.busy) lifecycle.togglePinned()
              },
            },
            { text: uiText('Open Bot'), onPress: () => onOpen(row.task.id, row.runtimeId) },
            { text: uiText('Cancel'), style: 'cancel' },
          ])
        }
        hitSlop={capsule ? { top: 6, bottom: 6 } : undefined}
        style={({ pressed }) =>
          capsule
            ? {
                flexDirection: 'row',
                alignItems: 'center',
                minHeight: 36,
                paddingVertical: 4,
                paddingLeft: 5,
                paddingRight: 13,
                gap: 8,
                borderRadius: 999,
                borderWidth: attention || unread ? 1 : highContrast ? 1 : 0.5,
                borderColor: attention ? attentionColor : unread ? colors.accent : colors.border,
                backgroundColor: pressed ? colors.selection : colors.surface,
              }
            : {
                gap: 10,
                flexDirection: rows ? 'row' : 'column',
                paddingHorizontal: rows ? 10 : 0,
                paddingVertical: 7,
                borderRadius: 12,
                alignItems: 'center',
                backgroundColor: pressed || attention ? colors.surface : undefined,
              }
        }
      >
        <View
          style={
            capsule
              ? {
                  borderRadius: 16,
                  position: 'relative',
                }
              : {
                  borderRadius: rows ? 22 : 32,
                  borderWidth: attention ? 2 : 1,
                  borderColor: attention ? attentionColor : colors.border,
                  padding: 2,
                }
          }
        >
          <BotAvatar
            avatar={row.task.bot?.avatar}
            name={row.task.title}
            round
            size={capsule ? 26 : rows ? 40 : 60}
          />
          {attention && (
            <View
              style={{
                position: 'absolute',
                top: capsule ? -3 : -4,
                right: capsule ? -3 : -4,
                borderRadius: 10,
                padding: 1,
                backgroundColor: capsule ? colors.surface : colors.background,
              }}
            >
              <Icon name="error" size={capsule ? 12 : 17} color={attentionColor} />
            </View>
          )}
          {unread && (
            <View
              testID={`Unread Bot ${row.key}`}
              style={{
                position: 'absolute',
                top: attention ? undefined : capsule ? -1 : -2,
                bottom: attention ? (capsule ? -1 : -2) : undefined,
                right: capsule ? -1 : -2,
                width: capsule ? 9 : 13,
                height: capsule ? 9 : 13,
                borderRadius: 7,
                borderWidth: 1.5,
                borderColor: capsule ? colors.surface : colors.background,
                backgroundColor: colors.accent,
              }}
            />
          )}
          {row.task.pinned && (
            <View
              style={{
                position: 'absolute',
                bottom: -2,
                left: -2,
                backgroundColor: capsule ? colors.surface : colors.background,
                borderRadius: 8,
                padding: capsule ? 1 : 2,
              }}
            >
              <Icon name="pin" size={capsule ? 9 : 12} color={colors.muted} />
            </View>
          )}
        </View>
        <View
          style={{
            flex: rows ? 1 : undefined,
            minWidth: 0,
            maxWidth: capsule ? 156 : undefined,
            width: rows || capsule ? undefined : '100%',
            gap: capsule ? 1 : 3,
          }}
        >
          <Text
            numberOfLines={1}
            style={[
              styles.text,
              {
                fontSize: rows ? 15.5 : capsule ? 13.5 : 14.5,
                lineHeight: rows ? 20 : capsule ? 18 : 19,
                letterSpacing: capsule ? -0.15 : undefined,
                textAlign: rows || capsule ? 'left' : 'center',
                color: colors.text,
                opacity: attention || unread || highContrast ? 1 : 0.92,
                fontWeight: attention || unread ? '600' : capsule ? '600' : '500',
              },
            ]}
          >
            {row.task.title}
          </Text>
          {attention && (
            <Text
              testID={`Bot attention ${row.key}`}
              style={{
                fontSize: capsule ? 11.5 : 12.5,
                lineHeight: capsule ? 15 : 17,
                fontWeight: '600',
                color: attentionColor,
                textAlign: rows || capsule ? 'left' : 'center',
              }}
            >
              {uiText(attention)}
            </Text>
          )}
        </View>
      </Pressable>
      {!!lifecycle.error && <Text accessibilityRole="alert">{lifecycle.error}</Text>}
    </View>
  )
}
