import { View, type ViewProps } from 'react-native'
import { useLiquidGlassBar } from './floating-chrome'
import { useInsideSheet } from './sheet'
import { Surface } from './surface'

/**
 * UIKit puts glass behind toolbar buttons only. Titles and inline headers bring their own.
 * A sheet header sits on the sheet's own surface, so it stays plain.
 */
export function BarSurface({
  interactive = false,
  ...props
}: ViewProps & { interactive?: boolean }) {
  const glass = useLiquidGlassBar()
  const insideSheet = useInsideSheet()
  return glass && !insideSheet ? (
    <Surface glass interactive={interactive} borderRadius={999} {...props} />
  ) : (
    <View {...props} />
  )
}
