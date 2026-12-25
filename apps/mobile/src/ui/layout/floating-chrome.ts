import { Platform } from 'react-native'
import { useLowPowerMode } from '../../runtime/state/power'
import { useTheme } from '../theme'

export const iosMajor = Platform.OS === 'ios' ? Number.parseInt(String(Platform.Version), 10) : 0

/** iOS bars float over scrolling content unless the person asked for solid surfaces or is saving power. */
export function useFloatingChrome() {
  const { highContrast, reduceTransparency } = useTheme()
  const lowPower = useLowPowerMode()
  return Platform.OS === 'ios' && !highContrast && !reduceTransparency && !lowPower
}

/** Before iOS 26 the bar itself is a material, so controls in it must not add another. */
export function useLiquidGlassBar() {
  return useFloatingChrome() && iosMajor >= 26
}
