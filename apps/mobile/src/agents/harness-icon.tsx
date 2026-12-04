import {
  harnessIconData,
  harnessIconProvider,
  type HarnessBrandTarget,
  type HarnessIconProvider,
} from '@dovo/protocol'
import Svg, { Path } from 'react-native-svg'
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

  const data = harnessIconData[harness ? harnessIconProvider(harness) : provider]
  return (
    <Svg
      width={size}
      height={size}
      viewBox={data.viewBox}
      fill={data.fill ?? colors.muted}
      accessible={false}
    >
      {data.paths.map((path) => (
        <Path key={path.d} d={path.d} opacity={path.opacity} />
      ))}
    </Svg>
  )
}
