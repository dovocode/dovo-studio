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

/**
 * Whether the system can draw real glass. Everything else shows a solid palette fill: a
 * see-through copy is hard to read and looks out of place beside the system's own controls.
 */
export function useLiquidGlass() {
  return useFloatingChrome() && iosMajor >= 26
}
