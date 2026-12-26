import { Pressable, StyleSheet, View } from 'react-native'
import {
  mostUrgentThreadGroupStatus,
  type ThreadGroup,
  type ThreadGroupMemberUrgency,
} from '@dovo/protocol'
import { designTokens, oklchToHex } from '@dovo/design'
import { Text } from '../ui/content/text'
import { Icon } from '../ui/controls/icon'
import { mdxTint } from '../ui/content/mdx-primitives'
import { useTheme, type MobileColors } from '../ui/theme'
import {
  updateMobilePreferences,
  useMobilePreferences,
} from '../runtime/preferences/app-preferences'

// No theme token is teal, and a syntax color can match the accent.
const TEAL = oklchToHex({ l: 0.68, c: 0.13, h: 180 })

const groupColors = (colors: MobileColors): Record<NonNullable<ThreadGroup['color']>, string> => ({
  default: colors.muted,
  blue: colors.accent,
  green: colors.success,
  amber: colors.warning,
  rose: colors.error,
  purple: colors.done,
  teal: TEAL,
})

const URGENCY_LABELS: Record<ThreadGroupMemberUrgency, string> = {
  'needs-input': 'Needs you',
  failed: 'Failed',
  running: 'Working',
  unread: 'Unread',
  idle: '',
}

export interface MobileThreadGroupSectionProps {
  group: ThreadGroup
  memberStatuses: readonly ThreadGroupMemberUrgency[]
  children: React.ReactNode
}

/** Collapsible mobile thread group with custom icon/color/tint and collapsed urgency badge. */
export function MobileThreadGroupSection({
  group,
  memberStatuses,
  children,
}: MobileThreadGroupSectionProps) {
  const { collapsedThreadGroups } = useMobilePreferences()
  const collapsed = collapsedThreadGroups.includes(group.id)
  const urgency = mostUrgentThreadGroupStatus(memberStatuses)
  const urgencyLabel = URGENCY_LABELS[urgency]
  const { colors, styles: themeStyles } = useTheme()
  const tintColor = group.tint
    ? mdxTint(groupColors(colors)[group.color ?? 'default'], '1c')
    : undefined

  const toggle = () => {
    const next = collapsed
      ? collapsedThreadGroups.filter((id) => id !== group.id)
      : [...collapsedThreadGroups, group.id]
    updateMobilePreferences({ collapsedThreadGroups: next })
  }

  return (
    <View style={[styles.container, tintColor ? { backgroundColor: tintColor } : null]}>
      <Pressable
        onPress={toggle}
        accessibilityRole="button"
        accessibilityState={{ expanded: !collapsed }}
        style={({ pressed }) => [styles.header, pressed && { backgroundColor: colors.selection }]}
      >
        <Text numberOfLines={1} style={[themeStyles.caption, styles.title, { color: colors.text }]}>
          {group.icon ? `${group.icon} ` : ''}
          {group.name}
        </Text>
        <View style={styles.meta}>
          {collapsed && !!urgencyLabel && <Text style={themeStyles.caption}>{urgencyLabel}</Text>}
          <Text style={[themeStyles.muted, styles.count]}>{group.members.length}</Text>
          <Icon name={collapsed ? 'next' : 'down'} size={14} color={colors.muted} />
        </View>
      </Pressable>
      {!collapsed && <View style={styles.body}>{children}</View>}
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    borderRadius: designTokens.radius.card,
    marginBottom: 8,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: designTokens.touchTarget,
    paddingHorizontal: 10,
  },
  title: { flex: 1, minWidth: 0 },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  count: { fontSize: 12, lineHeight: 16, fontVariant: ['tabular-nums'] },
  body: { paddingHorizontal: 4, paddingBottom: 6 },
})
