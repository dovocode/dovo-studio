import { useInterfaceText } from '@dovo/studio-core/interface-language'
import type { ReactNode } from 'react'
import { designTokens } from '@dovo/design'
import { Pressable, View } from 'react-native'
import { useTheme } from '../ui/theme'

export type HarnessRailItem = { id: string; label: string; icon: ReactNode }

/** The places to browse for a model, beside its list. Browsing never changes the thread. */
export function HarnessRail({
  items,
  browsed,
  inUse,
  onBrowse,
}: {
  items: readonly HarnessRailItem[]
  browsed: string | undefined
  inUse: string
  onBrowse: (id: string) => void
}) {
  const uiText = useInterfaceText()
  const { colors, highContrast } = useTheme()
  return (
    <View
      accessibilityLabel={uiText('Harnesses')}
      style={{
        gap: 4,
        paddingRight: 8,
        borderRightWidth: highContrast ? 1 : 0.5,
        borderRightColor: colors.border,
      }}
    >
      {items.map((item) => {
        const selected = item.id === browsed
        return (
          <Pressable
            key={item.id}
            accessibilityRole="button"
            accessibilityLabel={item.label}
            accessibilityValue={item.id === inUse ? { text: uiText('In use') } : undefined}
            accessibilityState={{ selected }}
            onPress={() => onBrowse(item.id)}
            style={({ pressed }) => ({
              width: designTokens.touchTarget,
              height: designTokens.touchTarget,
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: designTokens.radius.control,
              borderWidth: highContrast && selected ? 1 : 0,
              borderColor: colors.text,
              backgroundColor: selected ? colors.selection : 'transparent',
              opacity: pressed ? 0.6 : 1,
            })}
          >
            <View style={{ opacity: selected || highContrast ? 1 : 0.72 }}>{item.icon}</View>
            {item.id === inUse && (
              <View
                accessible={false}
                style={{
                  position: 'absolute',
                  top: 6,
                  right: 6,
                  width: 6,
                  height: 6,
                  borderRadius: 3,
                  backgroundColor: colors.accent,
                }}
              />
            )}
          </Pressable>
        )
      })}
    </View>
  )
}
