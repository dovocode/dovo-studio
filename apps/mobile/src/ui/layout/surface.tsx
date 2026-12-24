import { View, type ViewProps } from 'react-native'
import { useTheme } from '../theme'

export type SurfaceProps = ViewProps & {
  tinted?: boolean
  glass?: boolean
  interactive?: boolean
  borderRadius?: number
  glassVariant?: 'regular' | 'clear'
}

export function Surface({
  style,
  tinted = false,
  glass: _glass = false,
  interactive: _interactive = false,
  borderRadius,
  glassVariant: _glassVariant,
  ...props
}: SurfaceProps) {
  const { colors, highContrast } = useTheme()
  return (
    <View
      {...props}
      style={[
        { borderWidth: highContrast ? 1 : 0.5, borderColor: colors.border },
        typeof borderRadius === 'number' ? { borderRadius } : undefined,
        style,
        { backgroundColor: tinted ? colors.selection : colors.surface, shadowOpacity: 0 },
      ]}
    />
  )
}
