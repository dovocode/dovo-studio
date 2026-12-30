import type { ReactNode } from 'react'
import { Pressable, StyleSheet, View, type ViewStyle } from 'react-native'
import { designTokens } from '@dovo/design'
import { Text } from '../content/text'
import { useTheme } from '../theme'
import { Icon, type IconName } from './icon'

const capsuleHeight = 32

/** Keep a row of chips at its visible height while each chip owns a full touch target. */
export const chipRow = {
  marginVertical: (capsuleHeight - designTokens.touchTarget) / 2,
} satisfies ViewStyle

/** One capsule for filters, scopes and quick actions. The touch target is part of its layout
 * because a scroll view clips `hitSlop`. A selected chip is a tinted fill with an accent icon. */
export function Chip({
  label,
  onPress,
  selected = false,
  tone = 'neutral',
  icon,
  leading,
  trailingIcon,
  count,
  role = 'button',
  accessibilityLabel = label,
  expanded,
  disabled = false,
}: {
  label: string
  onPress: () => void
  selected?: boolean
  tone?: 'neutral' | 'accent' | 'warning' | 'danger'
  icon?: IconName
  leading?: ReactNode
  trailingIcon?: IconName
  count?: number
  role?: 'button' | 'tab'
  accessibilityLabel?: string
  expanded?: boolean
  disabled?: boolean
}) {
  const { colors, highContrast } = useTheme()
  const ink =
    tone === 'accent'
      ? colors.accent
      : tone === 'warning'
        ? colors.warning
        : tone === 'danger'
          ? colors.error
          : selected
            ? colors.text
            : colors.muted
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ selected, expanded, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{
        minHeight: designTokens.touchTarget,
        minWidth: designTokens.touchTarget,
        maxWidth: '100%',
        flexShrink: 1,
        justifyContent: 'center',
        opacity: disabled ? 0.45 : 1,
      }}
    >
      {({ pressed }) => (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 6,
            minHeight: capsuleHeight,
            paddingHorizontal: 12,
            paddingVertical: 4,
            borderRadius: designTokens.touchTarget / 2,
            borderWidth: highContrast ? 1 : StyleSheet.hairlineWidth,
            borderColor:
              tone === 'warning' || tone === 'danger'
                ? ink
                : selected
                  ? highContrast
                    ? colors.accent
                    : colors.selection
                  : colors.border,
            backgroundColor: selected || pressed ? colors.selection : colors.surface,
            transform: [{ scale: pressed ? 0.98 : 1 }],
          }}
        >
          {leading}
          {icon && (
            <Icon
              name={icon}
              size={13}
              color={selected && tone === 'neutral' ? colors.accent : ink}
            />
          )}
          <Text
            numberOfLines={1}
            style={{
              flexShrink: 1,
              color: ink,
              fontSize: 13,
              lineHeight: 18,
              fontWeight: '500',
              fontVariant: ['tabular-nums'],
            }}
          >
            {label}
          </Text>
          {count !== undefined && (
            <Text
              style={{
                color: colors.muted,
                fontSize: 12,
                lineHeight: 18,
                fontVariant: ['tabular-nums'],
              }}
            >
              {count}
            </Text>
          )}
          {trailingIcon && <Icon name={trailingIcon} size={11} color={ink} />}
        </View>
      )}
    </Pressable>
  )
}
