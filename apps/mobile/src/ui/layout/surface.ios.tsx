import { Capsule, Host, RoundedRectangle } from '@expo/ui/swift-ui'
import { foregroundStyle, glassEffect } from '@expo/ui/swift-ui/modifiers'
import { StyleSheet, View } from 'react-native'
import { useLowPowerMode } from '../../runtime/state/power'
import { useTheme } from '../theme'
import { iosMajor } from './floating-chrome'
import type { SurfaceProps } from './surface'

function resolvedBorderRadius(explicit: number | undefined, style: SurfaceProps['style']): number {
  if (typeof explicit === 'number') return explicit
  const flat = StyleSheet.flatten(style)
  if (typeof flat?.borderRadius === 'number') return flat.borderRadius
  return 16
}

export function Surface({
  style,
  tinted = false,
  glass = false,
  interactive = false,
  borderRadius,
  glassVariant = 'regular',
  children,
  ...props
}: SurfaceProps) {
  const { colors, mode, highContrast, reduceTransparency } = useTheme()
  const lowPower = useLowPowerMode()
  if (!glass || highContrast || reduceTransparency || lowPower || iosMajor < 17) {
    return (
      <View
        {...props}
        style={[
          { borderWidth: highContrast ? 1 : 0.5, borderColor: colors.border },
          typeof borderRadius === 'number' ? { borderRadius } : undefined,
          style,
          { backgroundColor: tinted ? colors.selection : colors.surface, shadowOpacity: 0 },
        ]}
      >
        {children}
      </View>
    )
  }

  const radius = resolvedBorderRadius(borderRadius, style)
  const isCapsule = radius >= 999
  const useLiquidGlass = iosMajor >= 26

  return (
    <View
      {...props}
      style={[
        { borderRadius: radius },
        style,
        useLiquidGlass
          ? {
              backgroundColor: 'transparent',
              borderWidth: 0,
              overflow: 'visible',
              shadowOpacity: 0,
            }
          : {
              backgroundColor: 'transparent',
              shadowOpacity: 0,
            },
      ]}
    >
      <View
        pointerEvents="none"
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          borderRadius: radius,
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
          {isCapsule ? (
            <Capsule
              modifiers={
                useLiquidGlass
                  ? [
                      foregroundStyle('transparent'),
                      glassEffect({
                        glass: { variant: glassVariant, interactive },
                        shape: 'capsule',
                      }),
                    ]
                  : [foregroundStyle({ type: 'material', material: 'regular' })]
              }
            />
          ) : (
            <RoundedRectangle
              cornerRadius={radius}
              modifiers={
                useLiquidGlass
                  ? [
                      foregroundStyle('transparent'),
                      glassEffect({
                        glass: { variant: glassVariant, interactive },
                        shape: 'roundedRectangle',
                        cornerRadius: radius,
                      }),
                    ]
                  : [foregroundStyle({ type: 'material', material: 'regular' })]
              }
            />
          )}
        </Host>
      </View>
      {children}
    </View>
  )
}
