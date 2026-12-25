import { Capsule, Host, RoundedRectangle } from '@expo/ui/swift-ui'
import { foregroundStyle, glassEffect } from '@expo/ui/swift-ui/modifiers'
import { StyleSheet, View } from 'react-native'
import { useTheme } from '../theme'
import { useLiquidGlass } from './floating-chrome'
import { SolidSurface, type SurfaceProps } from './solid-surface'

function resolvedBorderRadius(explicit: number | undefined, style: SurfaceProps['style']): number {
  if (typeof explicit === 'number') return explicit
  const flat = StyleSheet.flatten(style)
  if (typeof flat?.borderRadius === 'number') return flat.borderRadius
  return 16
}

export function Surface({ glass = false, interactive = false, ...props }: SurfaceProps) {
  const { mode } = useTheme()
  const liquidGlass = useLiquidGlass()
  if (!glass || !liquidGlass) return <SolidSurface {...props} />

  const { style, tinted: _tinted, borderRadius, children, ...view } = props
  const radius = resolvedBorderRadius(borderRadius, style)

  return (
    <View
      {...view}
      style={[
        { borderRadius: radius },
        style,
        {
          backgroundColor: 'transparent',
          borderWidth: 0,
          overflow: 'visible',
          shadowOpacity: 0,
        },
      ]}
    >
      <Host
        ignoreSafeArea="all"
        colorScheme={mode}
        pointerEvents="none"
        style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
      >
        {radius >= 999 ? (
          <Capsule
            modifiers={[
              foregroundStyle('transparent'),
              glassEffect({ glass: { variant: 'regular', interactive }, shape: 'capsule' }),
            ]}
          />
        ) : (
          <RoundedRectangle
            cornerRadius={radius}
            modifiers={[
              foregroundStyle('transparent'),
              glassEffect({
                glass: { variant: 'regular', interactive },
                shape: 'roundedRectangle',
                cornerRadius: radius,
              }),
            ]}
          />
        )}
      </Host>
      {children}
    </View>
  )
}
