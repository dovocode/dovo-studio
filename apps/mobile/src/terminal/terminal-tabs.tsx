import { useEffect, useRef, useState } from 'react'
import { Animated, View } from 'react-native'
import type { TerminalInfo } from '@dovo/protocol'
import { Action } from '../ui/controls/action'
import { AppScrollView, type AppScrollViewRef } from '../ui/layout/scroll'
import { useTheme } from '../ui/theme'
import type { mobileTerminalStatus } from './terminal-liveliness'

type Tab = { terminal: TerminalInfo; status: ReturnType<typeof mobileTerminalStatus> }

function Pulse({ color, bar }: { color: string; bar?: boolean }) {
  const [phase] = useState(() => new Animated.Value(0))
  useEffect(() => {
    const animation = Animated.loop(
      Animated.sequence(
        [1, 0].map((toValue) =>
          Animated.timing(phase, {
            toValue,
            duration: 650,
            useNativeDriver: true,
            isInteraction: false,
          }),
        ),
      ),
    )
    animation.start()
    return () => animation.stop()
  }, [phase])
  return (
    <Animated.View
      style={{
        backgroundColor: color,
        opacity: phase.interpolate({ inputRange: [0, 1], outputRange: [0.5, 1] }),
        ...(bar
          ? {
              height: 2,
              transform: [
                { scaleX: phase.interpolate({ inputRange: [0, 1], outputRange: [0.24, 1] }) },
              ],
            }
          : {
              width: 8,
              height: 8,
              borderRadius: 4,
              transform: [
                { scale: phase.interpolate({ inputRange: [0, 1], outputRange: [0.9, 1.25] }) },
              ],
            }),
      }}
    />
  )
}

export function TerminalTabs({
  tabs,
  selected,
  visible,
  onSelect,
}: {
  tabs: readonly Tab[]
  selected?: string
  visible: boolean
  onSelect: (id: string) => void
}) {
  const { colors, reduceMotion } = useTheme()
  const scroll = useRef<AppScrollViewRef>(null)
  const positions = useRef(new Map<string, number>())
  useEffect(() => {
    const x = selected && positions.current.get(selected)
    if (typeof x === 'number') scroll.current?.scrollTo({ x, animated: !reduceMotion })
  }, [selected, reduceMotion])
  return (
    <AppScrollView
      ref={scroll}
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="always"
      style={{ flex: 1 }}
      contentContainerStyle={{ alignItems: 'center', gap: 6, paddingHorizontal: 6 }}
    >
      {tabs.map(({ terminal, status }) => {
        const active = selected === terminal.id
        const color =
          status.tone === 'working' || (status.recent && status.tone === 'muted')
            ? colors.accent
            : colors[status.tone]
        const title = Array.from(terminal.title)
        const short = title.length > 18 ? title.slice(0, 17).join('') + '…' : terminal.title
        const percent = status.progress
        const animate = visible && !reduceMotion
        return (
          <View
            key={terminal.id}
            accessible
            accessibilityRole="tab"
            accessibilityLabel={`${terminal.title} · ${status.label}`}
            accessibilityState={{ selected: active }}
            onAccessibilityTap={() => onSelect(terminal.id)}
            onLayout={({ nativeEvent: { layout } }) => {
              const x = Math.max(0, layout.x - 6)
              positions.current.set(terminal.id, x)
              if (active) scroll.current?.scrollTo({ x, animated: false })
            }}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
              paddingHorizontal: 12,
              borderRadius: 18,
              backgroundColor: active ? colors.selection : colors.surface,
              borderWidth: 1,
              borderColor: active ? colors.accent : colors.border,
              overflow: 'hidden',
            }}
          >
            {status.recent && animate ? (
              <Pulse color={color} />
            ) : (
              <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color }} />
            )}
            <Action
              compact
              secondary
              label={percent == null ? short : `${short} ${percent}%`}
              onPress={() => onSelect(terminal.id)}
            />
          </View>
        )
      })}
    </AppScrollView>
  )
}

export function TerminalProgress({ status, visible }: { status: Tab['status']; visible: boolean }) {
  const { colors, reduceMotion } = useTheme()
  if (status.progress == null && !status.indeterminateProgress) return null
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityValue={
        status.progress == null
          ? { text: status.label }
          : { min: 0, max: 100, now: status.progress }
      }
      style={{ height: 2, backgroundColor: colors.border }}
    >
      {status.indeterminateProgress && visible && !reduceMotion ? (
        <Pulse color={colors.accent} bar />
      ) : (
        <View
          style={{ height: 2, width: `${status.progress ?? 100}%`, backgroundColor: colors.accent }}
        />
      )}
    </View>
  )
}
