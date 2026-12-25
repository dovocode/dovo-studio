import type { ReactNode } from 'react'

export type ClearScrollEdgeProps = {
  /** Also clear the bottom edge. A flipped list needs both, because UIKit mirrors its edges. */
  bottom?: boolean
  /** One scroll view or list. */
  children: ReactNode
}

/** Only iOS 26 draws a blur where a list passes under a bar. */
export function ClearScrollEdge({ children }: ClearScrollEdgeProps) {
  return children
}
