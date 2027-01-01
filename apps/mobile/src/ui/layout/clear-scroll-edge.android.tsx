import { requireNativeView, requireOptionalNativeModule } from 'expo'
import type { ComponentType } from 'react'
import type { ViewProps } from 'react-native'
import type { ClearScrollEdgeProps } from './clear-scroll-edge'

// Absent in an Android build that predates the native DovoScrollEdge module.
const NativeScrollEdge: ComponentType<ViewProps & { bottom: boolean }> | undefined =
  requireOptionalNativeModule('DovoScrollEdge') ? requireNativeView('DovoScrollEdge') : undefined

export function ClearScrollEdge({ bottom = false, children }: ClearScrollEdgeProps) {
  return NativeScrollEdge ? (
    <NativeScrollEdge bottom={bottom} style={{ flex: 1 }}>
      {children}
    </NativeScrollEdge>
  ) : (
    children
  )
}
