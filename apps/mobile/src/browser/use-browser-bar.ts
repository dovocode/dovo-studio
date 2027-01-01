import { useLayoutEffect, useRef, useState } from 'react'
import type { LayoutChangeEvent } from 'react-native'
import {
  browserBarPresentation,
  createBrowserScrollTracker,
  markBrowserScrollResized,
  offerBrowserScroll,
  resetBrowserScroll,
  setBrowserBarFolded,
  type BrowserBarHoldReason,
  type BrowserScrollSample,
} from '@dovo/protocol'

/** Tracks scroll velocity and viewport changes to fold or expand the floating browser bar cleanly. */
export function useBrowserBar(
  page: string,
  url: string,
  loading: boolean,
  hold: BrowserBarHoldReason,
) {
  const scroll = useRef(createBrowserScrollTracker())
  const viewport = useRef<{ width: number; height: number } | undefined>(undefined)
  const [folded, setFolded] = useState(false)
  const held = browserBarPresentation(true, hold) === 'expanded'
  const reset = () => {
    scroll.current = resetBrowserScroll()
    setFolded(false)
  }
  useLayoutEffect(reset, [page, url, held])
  useLayoutEffect(() => {
    if (loading) reset()
  }, [loading])
  const onScroll = (sample: Omit<BrowserScrollSample, 'nowMs'>) => {
    if (held) return
    const previous = scroll.current
    const next = offerBrowserScroll(previous, { ...sample, nowMs: Date.now() })
    scroll.current = next
    if (next.folded !== previous.folded) setFolded(next.folded)
  }
  const onLayout = ({ nativeEvent: { layout } }: LayoutChangeEvent) => {
    const previous = viewport.current
    viewport.current = layout
    if (previous && (previous.height !== layout.height || previous.width !== layout.width))
      scroll.current = markBrowserScrollResized(scroll.current, Date.now())
  }
  const expand = () => {
    scroll.current = setBrowserBarFolded(scroll.current, false)
    setFolded(false)
  }
  return { collapsed: folded && !held, onScroll, onLayout, expand }
}
