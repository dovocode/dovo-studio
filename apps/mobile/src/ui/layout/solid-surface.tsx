import { View, type ViewProps } from 'react-native'
import { useTheme } from '../theme'

export type SurfaceProps = ViewProps & {
  tinted?: boolean
  /** Controls that float over content. Only the system draws glass; anything else gets a solid fill. */
  glass?: boolean
  interactive?: boolean
  borderRadius?: number
}

export function SolidSurface({
  style,
  tinted = false,
  borderRadius,
  ...props
}: Omit<SurfaceProps, 'glass' | 'interactive'>) {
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
