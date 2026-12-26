import { Pressable, StyleSheet, View } from 'react-native'
import {
  mostUrgentThreadGroupStatus,
  type ThreadGroup,
  type ThreadGroupMemberUrgency,
} from '@dovo/protocol'
import { designTokens } from '@dovo/design'
import { Text } from '../ui/content/text'
import { Icon } from '../ui/controls/icon'
import { useTheme } from '../ui/theme'
import {
  updateMobilePreferences,
  useMobilePreferences,
} from '../runtime/preferences/app-preferences'

const COLOR_TINTS: Record<NonNullable<ThreadGroup['color']>, string> = {
  default: 'rgba(128,128,128,0.08)',
  blue: 'rgba(59,130,246,0.12)',
  green: 'rgba(34,197,94,0.12)',
  amber: 'rgba(245,158,11,0.12)',
  rose: 'rgba(244,63,94,0.12)',
  purple: 'rgba(168,85,247,0.12)',
  teal: 'rgba(20,184,166,0.12)',
}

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
  const { colors } = useTheme()
  const tintColor = group.tint ? COLOR_TINTS[group.color ?? 'default'] : undefined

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
        <Text style={styles.title}>
          {group.icon ? `${group.icon} ` : ''}
          {group.name}
        </Text>
        <View style={styles.meta}>
          {collapsed && !!urgencyLabel && <Text style={styles.urgency}>{urgencyLabel}</Text>}
          <Text style={styles.count}>{group.members.length}</Text>
          <Icon name={collapsed ? 'next' : 'down'} size={14} color={colors.muted} />
        </View>
      </Pressable>
      {!collapsed && <View style={styles.body}>{children}</View>}
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    borderRadius: 10,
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
  title: { fontSize: 13, fontWeight: '600' },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  urgency: { fontSize: 11, fontWeight: '600' },
  count: { fontSize: 11, opacity: 0.7 },
  body: { paddingHorizontal: 4, paddingBottom: 6 },
})
