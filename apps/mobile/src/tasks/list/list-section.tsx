import { Pressable, View } from 'react-native'
import { Icon } from '../../ui/controls/icon'
import { Text } from '../../ui/content/text'
import { useTheme, type MobileColors } from '../../ui/theme'
import { useThreadJumpNumber } from '../../shell/thread-jump'

const statusColor = (section: string, colors: MobileColors) => {
  switch (section) {
    case 'needs-input':
    case 'waiting':
      return colors.warning
    case 'working':
      return colors.accent
    case 'settled':
      return colors.success
    case 'snoozed':
      return colors.muted
  }
}

/** Collapsible heading shared by Threads and Workspace. */
export function ListSectionHeader({
  section,
  title,
  count,
  expanded,
  accessibilityLabel,
  spaced,
  onPress,
  onActions,
  actionsLabel,
}: {
  section: string
  title: string
  count: number
  expanded: boolean
  accessibilityLabel: string
  spaced: boolean
  onPress: () => void
  onActions?: () => void
  actionsLabel?: string
}) {
  const { colors, styles } = useTheme()
  const dot = statusColor(section, colors)
  return (
    <View style={{ marginTop: spaced ? 16 : 4, flexDirection: 'row', alignItems: 'center' }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityState={{ expanded }}
        hitSlop={{ top: 6, bottom: 6 }}
        onPress={onPress}
        onLongPress={onActions}
        style={({ pressed }) => ({
          flex: 1,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          minHeight: 32,
          paddingHorizontal: 8,
          borderRadius: 6,
          backgroundColor: pressed ? colors.selection : 'transparent',
        })}
      >
        {dot && <View style={{ width: 5, height: 5, borderRadius: 2.5, backgroundColor: dot }} />}
        <Text numberOfLines={1} style={[styles.caption, { flexShrink: 1 }]}>
          {title}
        </Text>
        <Text
          style={[
            styles.caption,
            {
              fontWeight: '500',
              fontVariant: ['tabular-nums'],
            },
          ]}
        >
          {count}
        </Text>
        <Icon name={expanded ? 'down' : 'next'} size={12} color={colors.muted} />
      </Pressable>
      {onActions && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={actionsLabel}
          hitSlop={{ top: 6, bottom: 6 }}
          onPress={onActions}
          style={({ pressed }) => ({
            width: 44,
            height: 32,
            borderRadius: 6,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: pressed ? colors.selection : 'transparent',
          })}
        >
          <Icon name="more" size={18} color={colors.muted} />
        </Pressable>
      )}
    </View>
  )
}

/** Shown over a row while Cmd or Ctrl is held, so the row keeps its layout. */
export function ThreadJumpBadge({ threadKey }: { threadKey: string }) {
  const { colors } = useTheme()
  const number = useThreadJumpNumber(threadKey)
  if (!number) return null
  return (
    <View
      testID={`Thread jump ${number}`}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        position: 'absolute',
        end: 8,
        top: 8,
        minWidth: 24,
        height: 24,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.elevated,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Text style={{ color: colors.text, fontSize: 13, fontWeight: '600' }}>{number}</Text>
    </View>
  )
}

/** Overlay for a row that waits for the user. It keeps the row aligned with the other rows. */
export function NeedsInputMarker() {
  const { colors } = useTheme()
  return (
    <View
      testID="Needs input marker"
      pointerEvents="none"
      style={{
        position: 'absolute',
        start: 0,
        top: 8,
        bottom: 8,
        width: 3,
        borderRadius: 1.5,
        backgroundColor: colors.warning,
      }}
    />
  )
}
