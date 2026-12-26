import { Platform } from 'react-native'
import { usePowerConstrained } from '../../runtime/state/power'
import { useTheme } from '../theme'

export const iosMajor = Platform.OS === 'ios' ? Number.parseInt(String(Platform.Version), 10) : 0

/** iOS bars float over scrolling content unless the person asked for solid surfaces or the device is power/thermally constrained. */
export function useFloatingChrome() {
  const { highContrast, reduceTransparency } = useTheme()
  const powerConstrained = usePowerConstrained()
  return Platform.OS === 'ios' && !highContrast && !reduceTransparency && !powerConstrained
}

/**
 * Whether the system can draw real glass. Everything else shows a solid palette fill: a
 * see-through copy is hard to read and looks out of place beside the system's own controls.
 */
export function useLiquidGlass() {
  return useFloatingChrome() && iosMajor >= 26
}
