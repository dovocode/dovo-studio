import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  sortDecisionDeckItems,
  type CapabilityLease,
  type DecisionDeckItem,
  type DecisionDeckResolution,
} from '@dovo/protocol'
import { useMemo, useRef, useState } from 'react'
import { Animated, PanResponder, Pressable, ScrollView, View } from 'react-native'
import { Text } from '../ui/content/text'
import { Action } from '../ui/controls/action'
import { useTheme } from '../ui/theme'
import {
  buildMobileDecisionResolution,
  filterActiveCapabilityLeases,
  formatLeaseTimeRemaining,
  resolveDecisionSwipeDirection,
} from './decision-deck-logic'

export {
  buildMobileDecisionResolution,
  filterActiveCapabilityLeases,
  formatLeaseTimeRemaining,
  projectDecisionDeckFromAttention,
  resolveDecisionSwipeDirection,
  type DecisionSwipeAction,
} from './decision-deck-logic'

export function MobileCapabilityLeaseBadges({
  supported,
  leases,
  onRevoke,
  nowMs,
}: {
  supported: boolean
  leases: readonly CapabilityLease[]
  onRevoke: (leaseId: string) => void | Promise<void>
  nowMs?: number
}) {
  const uiText = useInterfaceText()
  const { colors, styles } = useTheme()
  const referenceNow = nowMs ?? Date.now()
  const active = useMemo(
    () => (supported ? filterActiveCapabilityLeases(leases, referenceNow) : []),
    [supported, leases, referenceNow],
  )

  if (!supported || active.length === 0) return null

  return (
    <View style={{ gap: 6, paddingHorizontal: 10, paddingVertical: 6 }}>
      <Text style={[styles.muted, { fontSize: 12 }]}>
        {uiText('Active capability leases ({value0})', { value0: String(active.length) })}
      </Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: 8 }}
      >
        {active.map((lease) => (
          <View
            key={lease.id}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              paddingHorizontal: 10,
              paddingVertical: 6,
              borderRadius: 10,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: colors.surface,
            }}
          >
            <View style={{ gap: 2 }}>
              <Text style={[styles.text, { fontSize: 13, fontWeight: '600' }]}>{lease.label}</Text>
              <Text style={[styles.muted, { fontSize: 12 }]}>
                {`${lease.scope.maxRiskTier} · ${formatLeaseTimeRemaining(lease.expiresAt, referenceNow)}`}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={uiText('Revoke {value0}', { value0: lease.label })}
              onPress={() => void onRevoke(lease.id)}
              style={({ pressed }) => ({
                paddingHorizontal: 10,
                paddingVertical: 6,
                borderRadius: 8,
                borderWidth: 1,
                borderColor: colors.error,
                backgroundColor: pressed ? colors.selection : colors.elevated,
              })}
            >
              <Text style={{ fontSize: 12, fontWeight: '600', color: colors.error }}>
                {uiText('Revoke')}
              </Text>
            </Pressable>
          </View>
        ))}
      </ScrollView>
    </View>
  )
}

export function MobileDecisionDeck({
  supported,
  items,
  onResolve,
  onOpenItem,
  onSwitchToList,
  busy = false,
  deviceId,
}: {
  supported: boolean
  items: readonly DecisionDeckItem[]
  onResolve: (item: DecisionDeckItem, resolution: DecisionDeckResolution) => void | Promise<void>
  onOpenItem?: (item: DecisionDeckItem) => void
  onSwitchToList?: () => void
  busy?: boolean
  deviceId?: string
}) {
  const uiText = useInterfaceText()
  const { colors, styles, typography } = useTheme()
  const ordered = useMemo(() => sortDecisionDeckItems(items), [items])
  const [cursorIndex, setCursorIndex] = useState(0)
  const translate = useRef(new Animated.ValueXY()).current

  if (!supported) {
    return (
      <View style={[styles.card, { margin: 12, gap: 10 }]}>
        <Text style={[styles.text, { fontWeight: '600' }]}>
          {uiText('Decision Deck requires a newer computer runtime')}
        </Text>
        <Text style={styles.muted}>
          {uiText(
            'Update your connected computer to triage approvals across machines with swipe cards. Standard inbox triage remains available.',
          )}
        </Text>
        {onSwitchToList && (
          <Action secondary label={uiText('Open standard inbox')} onPress={onSwitchToList} />
        )}
      </View>
    )
  }

  if (ordered.length === 0) {
    return (
      <View style={[styles.card, { margin: 12, gap: 8 }]}>
        <Text style={[styles.text, { fontWeight: '600' }]}>{uiText('Decision Deck clear')}</Text>
        <Text style={styles.muted}>
          {uiText('No pending approvals, questions, or bot takeovers across paired computers.')}
        </Text>
      </View>
    )
  }

  const safeIndex = cursorIndex % ordered.length
  const current = ordered[safeIndex]!

  const dispatchDecision = (decision: DecisionDeckResolution['decision']) => {
    const requestId = `deck-${current.id}-${Date.now()}`
    const resolution = buildMobileDecisionResolution(
      current,
      decision,
      requestId,
      new Date().toISOString(),
      { deviceId },
    )
    translate.setValue({ x: 0, y: 0 })
    void onResolve(current, resolution)
  }

  const panResponder = PanResponder.create({
    onMoveShouldSetPanResponder: (_event, gesture) =>
      !busy && (Math.abs(gesture.dx) > 12 || Math.abs(gesture.dy) > 12),
    onPanResponderMove: Animated.event([null, { dx: translate.x, dy: translate.y }], {
      useNativeDriver: false,
    }),
    onPanResponderRelease: (_event, gesture) => {
      const action = resolveDecisionSwipeDirection(gesture.dx, gesture.dy)
      if (action) {
        dispatchDecision(action)
      } else {
        Animated.spring(translate, {
          toValue: { x: 0, y: 0 },
          useNativeDriver: false,
        }).start()
      }
    },
  })

  const urgencyColor =
    current.urgency === 'critical'
      ? colors.error
      : current.urgency === 'high'
        ? colors.warning
        : colors.accent

  return (
    <View style={{ padding: 12, gap: 12 }}>
      <View
        style={{
          flexDirection: 'row',
          justifyContent: 'space-between',
          alignItems: 'center',
        }}
      >
        <Text style={[styles.muted, { fontSize: 13 }]}>
          {uiText('Card {value0} of {value1}', {
            value0: String(safeIndex + 1),
            value1: String(ordered.length),
          })}
        </Text>
        <Text style={[styles.muted, { fontSize: 12 }]}>
          {uiText('Swipe right to approve, left to deny, up to snooze')}
        </Text>
      </View>

      <Animated.View
        {...panResponder.panHandlers}
        style={[
          styles.card,
          {
            gap: 10,
            borderWidth: 1,
            borderColor: urgencyColor,
            transform: translate.getTranslateTransform(),
          },
        ]}
      >
        <View
          style={{
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <Text style={{ fontSize: 12, fontWeight: '600', color: urgencyColor }}>
            {`${current.runtimeName} · ${current.kind}`}
          </Text>
          <Text style={{ fontSize: 12, fontWeight: '600', color: urgencyColor }}>
            {current.urgency}
          </Text>
        </View>

        <Text style={[styles.text, { fontSize: 17, fontWeight: '600' }]}>{current.title}</Text>
        <Text style={styles.muted}>{current.summary}</Text>

        {!!current.previewCode && (
          <View
            style={{
              padding: 10,
              borderRadius: 8,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: colors.elevated,
            }}
          >
            <Text
              style={[styles.text, { fontFamily: typography?.monospaceFontFamily, fontSize: 12 }]}
            >
              {current.previewCode}
            </Text>
          </View>
        )}

        <View style={{ flexDirection: 'row', gap: 8, paddingTop: 4 }}>
          <View style={{ flex: 1 }}>
            <Action
              label={uiText('Approve')}
              disabled={busy}
              onPress={() => dispatchDecision('approve')}
            />
          </View>
          <View style={{ flex: 1 }}>
            <Action
              secondary
              label={uiText('Snooze')}
              disabled={busy}
              onPress={() => dispatchDecision('snooze')}
            />
          </View>
          <View style={{ flex: 1 }}>
            <Action
              destructive
              secondary
              label={uiText('Deny')}
              disabled={busy}
              onPress={() => dispatchDecision('deny')}
            />
          </View>
        </View>

        <View style={{ flexDirection: 'row', gap: 8 }}>
          {onOpenItem && (
            <View style={{ flex: 1 }}>
              <Action secondary label={uiText('Open thread')} onPress={() => onOpenItem(current)} />
            </View>
          )}
          {ordered.length > 1 && (
            <View style={{ flex: 1 }}>
              <Action
                secondary
                label={uiText('Next card')}
                onPress={() => setCursorIndex((prev) => (prev + 1) % ordered.length)}
              />
            </View>
          )}
        </View>
      </Animated.View>
    </View>
  )
}
