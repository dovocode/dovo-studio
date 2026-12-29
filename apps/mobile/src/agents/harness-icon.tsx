import {
  harnessIconData,
  harnessIconProvider,
  type HarnessBrandTarget,
  type HarnessIconProvider,
} from '@dovo/protocol'
import { View } from 'react-native'
import Svg, { Path } from 'react-native-svg'
import { providerAccentKey, useAccentColor } from '../runtime/preferences/accent-color'
import { useTheme } from '../ui/theme'
export function HarnessIcon({
  provider,
  harness,
  size = 14,
}: {
  provider: HarnessIconProvider
  harness?: HarnessBrandTarget
  size?: number
}) {
  const { colors } = useTheme()
  const iconProvider = harness ? harnessIconProvider(harness) : provider
  const accent = useAccentColor(providerAccentKey(iconProvider))
  const data = harnessIconData[iconProvider]
  const glyph = accent ? size * 0.72 : size
  const icon = (
    <Svg
      width={glyph}
      height={glyph}
      viewBox={data.viewBox}
      fill={accent?.foreground ?? data.fill ?? colors.muted}
      accessible={false}
    >
      {data.paths.map((path) => (
        <Path key={path.d} d={path.d} opacity={path.opacity} />
      ))}
    </Svg>
  )
  if (!accent) return icon
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size * 0.28,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: accent.background,
      }}
    >
      {icon}
    </View>
  )
}
