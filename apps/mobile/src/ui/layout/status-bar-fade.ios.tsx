import { View } from 'react-native'
import { useTheme } from '../theme'
import { useChromeInsets } from './chrome-insets'
import { useLiquidGlass } from './floating-chrome'

const headerRowHeight = 46
const FADE_STOPS = [0.92, 0.82, 0.68, 0.5, 0.3, 0.12] as const

/** Keeps the clock readable over scrolling text without SVG rasterization on every scroll frame. */
export function StatusBarFade() {
  const { colors } = useTheme()
  const height = useChromeInsets().top - headerRowHeight
  const glass = useLiquidGlass()
  if (!glass || height <= 0) return null
  return (
    <View
      pointerEvents="none"
      style={{ position: 'absolute', top: 0, left: 0, right: 0, height, zIndex: 1 }}
    >
      {FADE_STOPS.map((opacity, index) => (
        <View key={index} style={{ flex: 1, backgroundColor: colors.background, opacity }} />
      ))}
    </View>
  )
}
