import { Capsule, Host } from '@expo/ui/swift-ui'
import { foregroundStyle, glassEffect } from '@expo/ui/swift-ui/modifiers'
import { Platform, View, type ViewProps } from 'react-native'
import { Surface } from '../ui/layout/surface'
import { useTheme } from '../ui/theme'

const iosMajor = Platform.OS === 'ios' ? Number.parseInt(String(Platform.Version), 10) : 0

export function BrowserBarSurface({ style, children, ...props }: ViewProps) {
  const { colors, mode, highContrast, reduceTransparency } = useTheme()
  if (highContrast || reduceTransparency || iosMajor < 17)
    return (
      <Surface {...props} style={[{ borderRadius: 999 }, style]}>
        {children}
      </Surface>
    )
  const useLiquidGlass = iosMajor >= 26
  return (
    <View {...props} style={[{ borderRadius: 999 }, style]}>
      <View
        pointerEvents="none"
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          borderRadius: 999,
          ...(useLiquidGlass
            ? undefined
            : {
                overflow: 'hidden',
                borderWidth: 0.5,
                borderColor: colors.border,
              }),
        }}
      >
        <Host
          ignoreSafeArea="all"
          colorScheme={mode}
          style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
        >
          <Capsule
            modifiers={
              useLiquidGlass
                ? [
                    foregroundStyle('transparent'),
                    glassEffect({
                      glass: { variant: 'regular', interactive: true },
                      shape: 'capsule',
                    }),
                  ]
                : [foregroundStyle({ type: 'material', material: 'regular' })]
            }
          />
        </Host>
      </View>
      {children}
    </View>
  )
}
