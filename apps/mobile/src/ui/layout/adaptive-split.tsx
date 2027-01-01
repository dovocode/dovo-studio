import type { ReactNode } from 'react'
import { View, useWindowDimensions } from 'react-native'
import { useTheme } from '../theme'

export const TABLET_SPLIT_MIN_WIDTH = 768

export function useTabletSplit() {
  const { width } = useWindowDimensions()
  const isTabletSplit = width >= TABLET_SPLIT_MIN_WIDTH
  const masterWidth = Math.min(420, Math.max(300, Math.round(width * 0.38)))
  return { isTabletSplit, masterWidth, width }
}

/** Adaptive two-pane master/detail layout for tablet widths (>= 768dp) (#39). */
export function AdaptiveSplitView({
  master,
  detail,
  enabled = true,
}: {
  master: ReactNode
  detail: ReactNode
  enabled?: boolean
}) {
  const { isTabletSplit, masterWidth } = useTabletSplit()
  const { colors, highContrast } = useTheme()

  if (!enabled || !isTabletSplit) return <>{master}</>

  return (
    <View style={{ flex: 1, flexDirection: 'row', minHeight: 0 }}>
      <View
        style={{
          width: masterWidth,
          borderRightWidth: highContrast ? 1 : 0.5,
          borderRightColor: colors.border,
          minHeight: 0,
        }}
      >
        {master}
      </View>
      <View style={{ flex: 1, minWidth: 0, minHeight: 0 }}>{detail}</View>
    </View>
  )
}
