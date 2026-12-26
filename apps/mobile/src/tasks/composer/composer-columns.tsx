import type { ReactNode } from 'react'
import { designTokens } from '@dovo/design'
import { View } from 'react-native'

/** Space between the composer's edge and its buttons. The activity card above it uses the same. */
export const COMPOSER_PADDING = 4

/** Where text starts, right after a button or an icon column. */
export const COMPOSER_TEXT_EDGE = COMPOSER_PADDING + designTokens.touchTarget

/** As wide as the composer's own buttons, so icons and text line up with the row below. */
export function ActivityIconColumn({ children }: { children: ReactNode }) {
  return (
    <View
      style={{
        width: designTokens.touchTarget,
        flexShrink: 0,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {children}
    </View>
  )
}
