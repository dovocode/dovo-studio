import type { ViewProps } from 'react-native'
import { Surface } from '../ui/layout/surface'

export function BrowserBarSurface(props: ViewProps) {
  return <Surface glass interactive borderRadius={999} {...props} />
}
