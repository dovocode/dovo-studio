import { requireNativeView, requireOptionalNativeModule } from 'expo'
import type { ComponentType } from 'react'
import type { ViewProps } from 'react-native'
import type { ClearScrollEdgeProps } from './clear-scroll-edge'

// Absent in an app build that predates the module.
const NativeScrollEdge: ComponentType<ViewProps & { bottom: boolean }> | undefined =
  requireOptionalNativeModule('DovoScrollEdge') ? requireNativeView('DovoScrollEdge') : undefined

/** Removes UIKit's blurred band, so only the glass controls cover the content below them. */
export function ClearScrollEdge({ bottom = false, children }: ClearScrollEdgeProps) {
  return NativeScrollEdge ? (
    <NativeScrollEdge bottom={bottom} style={{ flex: 1 }}>
      {children}
    </NativeScrollEdge>
  ) : (
    children
  )
}
