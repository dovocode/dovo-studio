import { useId } from 'react'
import { View } from 'react-native'
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg'
import { useTheme } from '../theme'
import { useChromeInsets } from './chrome-insets'
import { useLiquidGlassBar } from './floating-chrome'

const headerRowHeight = 46

/** Keeps the clock readable over scrolling text and leaves the glass header row clear. */
export function StatusBarFade() {
  const { colors } = useTheme()
  const height = useChromeInsets().top - headerRowHeight
  const glass = useLiquidGlassBar()
  const id = useId()
  if (!glass || height <= 0) return null
  return (
    <View
      pointerEvents="none"
      style={{ position: 'absolute', top: 0, left: 0, right: 0, height, zIndex: 1 }}
    >
      <Svg width="100%" height={height}>
        <Defs>
          <LinearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={colors.background} stopOpacity={0.92} />
            <Stop offset="0.55" stopColor={colors.background} stopOpacity={0.62} />
            <Stop offset="1" stopColor={colors.background} stopOpacity={0} />
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height={height} fill={`url(#${id})`} />
      </Svg>
    </View>
  )
}
