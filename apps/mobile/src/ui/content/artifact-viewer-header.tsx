import type { ReactNode } from 'react'
import { Pressable, View } from 'react-native'
import { designTokens } from '@dovo/design'
import { Icon, type IconName } from '../controls/icon'
import { Surface } from '../layout/surface'
import { useTheme } from '../theme'
import { Text } from './text'

export const artifactHeaderSpacing = {
  horizontal: 12,
  top: 4,
  between: 4,
  bottom: 8,
} as const

/** The title row and the action bar are both one touch target high. */
export const artifactHeaderHeight =
  artifactHeaderSpacing.top +
  designTokens.touchTarget +
  artifactHeaderSpacing.between +
  designTokens.touchTarget +
  artifactHeaderSpacing.bottom

export type ArtifactViewerAction = {
  label: string
  caption: string
  icon: IconName
  onPress: () => void
  disabled?: boolean
  selected?: boolean
}

function ArtifactAction({
  label,
  caption,
  icon,
  onPress,
  disabled = false,
  selected = false,
}: ArtifactViewerAction) {
  const { colors } = useTheme()
  const color = selected ? colors.accent : colors.text
  return (
    <Pressable
      testID={label}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled, selected }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        // The caption sets the smallest width, so no caption is cut. Free space is shared.
        flexGrow: 1,
        flexShrink: 0,
        flexBasis: 'auto',
        minWidth: designTokens.touchTarget,
        minHeight: designTokens.touchTarget,
        paddingHorizontal: 6,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 2,
        borderRadius: 999,
        backgroundColor: selected || pressed ? colors.selection : 'transparent',
        opacity: disabled ? 0.4 : 1,
      })}
    >
      <Icon name={icon} size={18} color={color} />
      <Text
        accessible={false}
        maxFontSizeMultiplier={1.2}
        style={{ fontSize: 12, lineHeight: 14, color }}
      >
        {caption}
      </Text>
    </Pressable>
  )
}

/** Title, condensed details and actions of the artifact viewer in one compact block. */
export function ArtifactViewerHeader({
  title,
  details,
  leading,
  trailing,
  actions,
}: {
  title: string
  details: string
  leading?: ReactNode
  trailing?: ReactNode
  actions: readonly ArtifactViewerAction[]
}) {
  const { colors } = useTheme()
  return (
    <View
      style={{
        paddingHorizontal: artifactHeaderSpacing.horizontal,
        paddingTop: artifactHeaderSpacing.top,
        paddingBottom: artifactHeaderSpacing.bottom,
        gap: artifactHeaderSpacing.between,
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          minHeight: designTokens.touchTarget,
          paddingLeft: 4,
        }}
      >
        {leading}
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text
            accessibilityRole="header"
            numberOfLines={1}
            style={{ fontSize: 16, lineHeight: 20, fontWeight: '600', color: colors.text }}
          >
            {title}
          </Text>
          <Text numberOfLines={1} style={{ fontSize: 12, lineHeight: 16, color: colors.muted }}>
            {details}
          </Text>
        </View>
        {trailing}
      </View>
      <Surface glass interactive borderRadius={999} style={{ flexDirection: 'row' }}>
        {actions.map((action) => (
          <ArtifactAction key={action.icon} {...action} />
        ))}
      </Surface>
    </View>
  )
}
