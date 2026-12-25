import { Pressable, View } from 'react-native'
import { Icon } from '../../ui/controls/icon'
import { Text } from '../../ui/content/text'
import { useTheme, type MobileColors } from '../../ui/theme'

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
}: {
  section: string
  title: string
  count: number
  expanded: boolean
  accessibilityLabel: string
  spaced: boolean
  onPress: () => void
}) {
  const { colors, styles, highContrast } = useTheme()
  const dot = statusColor(section, colors)
  return (
    <View style={{ marginTop: spaced ? 10 : 2 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityState={{ expanded }}
        hitSlop={{ top: 6, bottom: 6 }}
        onPress={onPress}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          minHeight: 32,
          paddingVertical: 5,
          paddingHorizontal: 8,
          borderRadius: 6,
          opacity: pressed ? 0.65 : 1,
        })}
      >
        <Icon name={expanded ? 'down' : 'next'} size={11} color={colors.muted} />
        {dot && <View style={{ width: 5, height: 5, borderRadius: 2.5, backgroundColor: dot }} />}
        <Text
          numberOfLines={1}
          style={[
            styles.muted,
            {
              flexShrink: 1,
              fontSize: 11.5,
              lineHeight: 15,
              fontWeight: '500',
              letterSpacing: 0.5,
              textTransform: 'uppercase',
            },
          ]}
        >
          {title}
        </Text>
        <Text
          style={[
            styles.muted,
            {
              fontSize: 11.5,
              lineHeight: 15,
              fontWeight: '500',
              opacity: highContrast ? 1 : 0.72,
              fontVariant: ['tabular-nums'],
            },
          ]}
        >
          {count}
        </Text>
      </Pressable>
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
