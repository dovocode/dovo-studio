import { createContext, useContext, type ReactNode } from 'react'
import {
  Platform,
  Pressable,
  StyleSheet,
  View,
  type AccessibilityRole,
  type AccessibilityState,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native'
import { Text } from './text'
import { useTheme, type MobileTheme } from '../theme'
import { horizontalScrollProps, scrollIndicatorStyle } from '../layout/scroll'

/** Tracks nested surface depth so only top-level MDX containers draw a card frame. */
export const MdxSurfaceDepth = createContext(0)

export const MDX_HORIZONTAL_SCROLL_PROPS = {
  horizontal: true,
  directionalLockEnabled: true,
  nestedScrollEnabled: true,
  alwaysBounceHorizontal: false,
  alwaysBounceVertical: false,
  showsHorizontalScrollIndicator: true,
  persistentScrollbar: true,
  keyboardShouldPersistTaps: 'handled',
} as const

export function useMdxHorizontalScrollProps(showsIndicator = true) {
  const { mode } = useTheme()
  return horizontalScrollProps(mode, { showsIndicator, persistent: showsIndicator })
}

export { scrollIndicatorStyle }

/**
 * Detects real inline Markdown syntax without falsely matching identifiers like `user_id`.
 */
export const HAS_INLINE_MARKDOWN_RE =
  /`[^`]+`|\[[^\]]+\]\([^)]+\)|\*\*[^*]+\*\*|(?:^|[\s(])_[^_\s][^_]*_(?=$|[\s).,!?:;])|~~[^~]+~~|<https?:\/\/|mailto:/i

export function mdxMonoFont(theme: MobileTheme): string {
  return theme.typography?.monospaceFontFamily ?? (Platform.OS === 'ios' ? 'Menlo' : 'monospace')
}

export function mdxHairline(highContrast: boolean): number {
  return highContrast ? 1 : StyleSheet.hairlineWidth
}

/** Appends a 2-digit hex alpha suffix when `color` is `#RRGGBB`, otherwise returns it unchanged. */
export function mdxTint(color: string, alphaHex: string): string {
  if (/^#[0-9a-fA-F]{6}$/.test(color)) {
    return `${color}${alphaHex}`
  }
  return color
}

export function useMdxType() {
  const theme = useTheme()
  const scale = theme.typography?.textScale ?? 1
  const mono = mdxMonoFont(theme)
  // `Text` in ui/content/text.tsx applies `typography.textScale` automatically; return base
  // sizes here so text is not scaled twice, while keeping `scale` available for raw TextInputs.
  return {
    scale,
    mono,
    title: {
      fontSize: 17,
      lineHeight: 22,
      fontWeight: '600' as const,
      letterSpacing: -0.2,
    } satisfies TextStyle,
    body: {
      fontSize: 16,
      lineHeight: 23,
      fontWeight: '400' as const,
    } satisfies TextStyle,
    rowTitle: {
      fontSize: 16,
      lineHeight: 22,
      fontWeight: '600' as const,
    } satisfies TextStyle,
    secondary: {
      fontSize: 14,
      lineHeight: 20,
      fontWeight: '400' as const,
    } satisfies TextStyle,
    label: {
      fontSize: 13,
      lineHeight: 18,
      fontWeight: '500' as const,
    } satisfies TextStyle,
    metric: {
      fontSize: 24,
      lineHeight: 29,
      fontWeight: '700' as const,
      letterSpacing: -0.4,
      fontVariant: ['tabular-nums'],
    } satisfies TextStyle,
    tabular: {
      fontVariant: ['tabular-nums'],
    } satisfies TextStyle,
    code: {
      fontFamily: mono,
      fontSize: 13,
      lineHeight: 19,
    } satisfies TextStyle,
  }
}

export function MdxDivider({
  insetLeft = 0,
  style,
}: {
  insetLeft?: number
  style?: StyleProp<ViewStyle>
}) {
  const { colors, highContrast } = useTheme()
  return (
    <View
      style={[
        {
          height: mdxHairline(highContrast),
          backgroundColor: colors.border,
          marginLeft: insetLeft,
        },
        style,
      ]}
    />
  )
}

/**
 * Single-frame mobile surface container.
 * Depth 0 renders a native card surface with theme radius and hairline border.
 * Nested panels (depth > 0) drop redundant card chrome and render cleanly inline.
 */
export function MdxPanel({
  children,
  style,
  tintedColor,
  padded = false,
  forceFrame = false,
}: {
  children: ReactNode
  style?: StyleProp<ViewStyle>
  tintedColor?: string
  padded?: boolean
  forceFrame?: boolean
}) {
  const theme = useTheme()
  const { colors, highContrast } = theme
  const depth = useContext(MdxSurfaceDepth)
  const radius = theme.styles.card.borderRadius ?? 14
  const isFramed = depth === 0 || forceFrame

  const baseStyle: ViewStyle = isFramed
    ? {
        backgroundColor: tintedColor ? mdxTint(tintedColor, '14') : colors.surface,
        borderRadius: radius,
        borderWidth: tintedColor ? 0 : mdxHairline(highContrast),
        borderColor: tintedColor ? 'transparent' : colors.border,
        overflow: 'hidden',
        ...(padded ? { padding: 14 } : null),
      }
    : {
        backgroundColor: tintedColor ? mdxTint(tintedColor, '12') : 'transparent',
        borderRadius: tintedColor ? Math.max(10, radius - 4) : 0,
        borderWidth: 0,
        overflow: tintedColor ? 'hidden' : 'visible',
        ...(tintedColor ? { padding: 12 } : null),
      }

  return (
    <MdxSurfaceDepth.Provider value={depth + 1}>
      <View style={[baseStyle, style]}>{children}</View>
    </MdxSurfaceDepth.Provider>
  )
}

export function MdxBadge({
  label,
  color,
  mutedBackground = false,
}: {
  label: string
  color: string
  mutedBackground?: boolean
}) {
  const { colors } = useTheme()
  const type = useMdxType()
  return (
    <View
      style={{
        alignSelf: 'flex-start',
        borderRadius: 999,
        backgroundColor: mutedBackground ? colors.elevated : mdxTint(color, '1c'),
        paddingHorizontal: 9,
        paddingVertical: 3,
      }}
    >
      <Text numberOfLines={1} style={[type.label, type.tabular, { color, fontWeight: '600' }]}>
        {label}
      </Text>
    </View>
  )
}

export function MdxPressable({
  children,
  onPress,
  disabled,
  accessibilityRole,
  accessibilityLabel,
  accessibilityState,
  style,
  minHeight = 44,
}: {
  children: ReactNode
  onPress?: () => void
  disabled?: boolean
  accessibilityRole: AccessibilityRole
  accessibilityLabel?: string
  accessibilityState?: AccessibilityState
  style?: StyleProp<ViewStyle>
  minHeight?: number
}) {
  const { colors } = useTheme()
  return (
    <Pressable
      accessibilityRole={accessibilityRole}
      accessibilityLabel={accessibilityLabel}
      accessibilityState={accessibilityState}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        { minHeight, justifyContent: 'center' },
        disabled ? { opacity: 0.45 } : null,
        style,
        pressed && !disabled ? { backgroundColor: colors.selection } : null,
      ]}
    >
      {children}
    </Pressable>
  )
}
