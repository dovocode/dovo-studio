import { View, type ViewProps } from 'react-native'
import { useLiquidGlassBar } from './floating-chrome'
import { Surface } from './surface'

/** UIKit puts glass behind toolbar buttons only. Titles and inline headers bring their own. */
export function BarSurface(props: ViewProps) {
  return useLiquidGlassBar() ? <Surface glass borderRadius={999} {...props} /> : <View {...props} />
}
