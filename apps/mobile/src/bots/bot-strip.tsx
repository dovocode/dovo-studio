import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useMobilePreferences } from '../runtime/preferences/app-preferences'
import { memo, useMemo } from 'react'
import { Alert, Pressable, StyleSheet, View, type DimensionValue } from 'react-native'
import { compareBotActivity, hasUnreadTaskActivity } from '@dovo/protocol'
import { Text } from '../ui/content/text'
import { AppScrollView as ScrollView } from '../ui/layout/scroll'
import { useTheme } from '../ui/theme'
import type { TaskListRowData } from '../tasks/list/task-list-projection'
import { BotAvatar } from './bot-avatar'
import { Icon } from '../ui/controls/icon'
import { useTaskLifecycle } from '../tasks/detail/use-task-lifecycle'

export const BotStrip = memo(function BotStrip({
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
  const sortedEntries = useMemo(
    () =>
      [...entries].sort(
        (a, b) => compareBotActivity(a.row.task, b.row.task) || a.row.key.localeCompare(b.row.key),
      ),
    [entries],
  )
  if (botsInThreads === false || (!entries.length && !onCreate)) return null
  const tiles = (
    <>
      {sortedEntries.map((entry) => (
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
                  width: 56,
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 5,
                  paddingVertical: 3,
                  borderRadius: 12,
                  backgroundColor: pressed ? colors.selection : 'transparent',
                  opacity: createDisabled ? 0.5 : 1,
                }
              : {
                  width,
                  flexDirection: rows ? 'row' : 'column',
                  paddingHorizontal: rows ? 8 : 2,
                  gap: 8,
                  paddingVertical: 6,
                  borderRadius: 10,
                  alignItems: 'center',
                  backgroundColor: pressed ? colors.selection : 'transparent',
                  opacity: createDisabled ? 0.5 : 1,
                }
          }
        >
          {horizontal ? (
            <>
              <View
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: 22,
                  borderStyle: 'dashed',
                  borderWidth: 1,
                  borderColor: colors.border,
                  backgroundColor: colors.background,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Icon name="add" size={18} color={colors.muted} />
              </View>
              {!!entries.length && (
                <Text
                  numberOfLines={1}
                  style={[
                    styles.muted,
                    {
                      fontSize: 12,
                      lineHeight: 16,
                      fontWeight: '500',
                      textAlign: 'center',
                    },
                  ]}
                >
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
                    { fontSize: rows ? 15 : 14, lineHeight: 19, textAlign: 'center' },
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
        gap: 4,
        paddingTop: 8,
        paddingBottom: 12,
        marginBottom: 6,
        borderBottomWidth: highContrast ? 1 : 0,
        borderBottomColor: colors.border,
      }}
    >
      {horizontal ? (
        <ScrollView
          horizontal
          contentContainerStyle={{ gap: 14, paddingVertical: 2, paddingHorizontal: 6 }}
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
})

const BotTile = memo(function BotTile({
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

  const { colors, mode, styles, highContrast } = useTheme()
  const lifecycle = useTaskLifecycle(row.task, row.runtimeId)
  const unread = hasUnreadTaskActivity(row.task)
  const attention = row.needsInput
    ? 'Needs input'
    : row.task.status === 'failed'
      ? 'Failed'
      : undefined
  const attentionColor = row.needsInput ? colors.warning : colors.error
  // White sticker backgrounds glare on dark surfaces. Bots that need a look keep full brightness.
  const restingAvatarOpacity = mode === 'dark' && !highContrast && !attention && !unread ? 0.84 : 1
  const ring = highContrast ? 1 : StyleSheet.hairlineWidth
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
                width: attention ? 64 : 56,
                flexDirection: 'column',
                alignItems: 'center',
                gap: 5,
                paddingVertical: 3,
                paddingHorizontal: attention ? 3 : 0,
                borderRadius: 12,
                backgroundColor: pressed
                  ? colors.selection
                  : attention
                    ? colors.surface
                    : 'transparent',
              }
            : {
                gap: 8,
                flexDirection: rows ? 'row' : 'column',
                paddingHorizontal: rows ? 8 : 0,
                paddingVertical: 6,
                borderRadius: 10,
                alignItems: 'center',
                backgroundColor: pressed
                  ? colors.selection
                  : attention
                    ? colors.surface
                    : undefined,
              }
        }
      >
        <View
          style={
            capsule
              ? {
                  width: 44,
                  height: 44,
                  borderRadius: 22,
                  borderWidth: attention ? ring : 0,
                  borderColor: attentionColor,
                  alignItems: 'center',
                  justifyContent: 'center',
                  position: 'relative',
                }
              : {
                  borderRadius: rows ? 22 : 32,
                  borderWidth: ring,
                  borderColor: attention ? attentionColor : colors.border,
                  padding: 2,
                }
          }
        >
          <View style={{ opacity: restingAvatarOpacity }}>
            <BotAvatar
              botId={row.task.id}
              avatar={row.task.bot?.avatar}
              name={row.task.title}
              round
              size={capsule ? (attention ? 40 : 42) : rows ? 40 : 60}
            />
          </View>
          {capsule && !row.online && (
            <View
              style={{
                position: 'absolute',
                bottom: -1,
                right: -1,
                width: 9,
                height: 9,
                borderRadius: 4.5,
                borderWidth: 1.5,
                borderColor: colors.background,
                backgroundColor: colors.muted,
              }}
            />
          )}
          {attention && (
            <View
              style={{
                position: 'absolute',
                top: capsule ? -2 : -4,
                right: capsule ? -2 : -4,
                borderRadius: 10,
                padding: 1,
                backgroundColor: colors.background,
              }}
            >
              <Icon name="error" size={capsule ? 14 : 17} color={attentionColor} />
            </View>
          )}
          {unread && (
            <View
              testID={`Unread Bot ${row.key}`}
              style={{
                position: 'absolute',
                top: attention ? undefined : -2,
                bottom: attention ? (capsule ? undefined : -2) : undefined,
                left: attention && capsule ? -2 : undefined,
                right: attention && capsule ? undefined : -2,
                width: capsule ? 12 : 13,
                height: capsule ? 12 : 13,
                borderRadius: 7,
                borderWidth: 2,
                borderColor: colors.background,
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
                backgroundColor: colors.background,
                borderRadius: 8,
                padding: 2,
              }}
            >
              <Icon name="pin" size={capsule ? 10 : 12} color={colors.muted} />
            </View>
          )}
        </View>
        <View
          style={{
            flex: rows ? 1 : undefined,
            minWidth: 0,
            width: rows ? undefined : '100%',
            gap: capsule ? 1 : 3,
          }}
        >
          <Text
            numberOfLines={1}
            style={[
              styles.text,
              {
                fontSize: rows ? 16 : capsule ? 12 : 15,
                lineHeight: rows ? 20 : capsule ? 15 : 19,
                letterSpacing: capsule ? -0.1 : undefined,
                textAlign: rows ? 'left' : 'center',
                color: attention || unread || !capsule ? colors.text : colors.muted,
                opacity: 1,
                fontWeight: attention || unread ? '600' : '500',
              },
            ]}
          >
            {row.task.title}
          </Text>
          {attention && (
            <Text
              testID={`Bot attention ${row.key}`}
              style={{
                fontSize: capsule ? 12 : 13,
                lineHeight: capsule ? 14 : 17,
                fontWeight: '600',
                color: attentionColor,
                textAlign: rows ? 'left' : 'center',
              }}
            >
              {uiText(attention)}
            </Text>
          )}
        </View>
      </Pressable>
      {!!lifecycle.error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {lifecycle.error}
        </Text>
      )}
    </View>
  )
})
