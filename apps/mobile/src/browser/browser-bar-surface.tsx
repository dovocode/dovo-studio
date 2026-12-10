import type { ViewProps } from 'react-native'
import { Surface } from '../ui/layout/surface'

export function BrowserBarSurface({ style, ...props }: ViewProps) {
  return <Surface {...props} style={[{ borderRadius: 999 }, style]} />
}
