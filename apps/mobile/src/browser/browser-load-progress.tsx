import {
  createBrowserLoadProgressState,
  isBrowserLoadProgressActive,
  stepBrowserLoadProgress,
} from '@dovo/protocol'
import { useEffect, useRef, useState } from 'react'
import { View } from 'react-native'

export function BrowserLoadProgress({
  loading,
  loadProgress,
  color,
  reducedMotion,
  inset,
}: {
  loading: boolean
  loadProgress?: number
  color: string
  reducedMotion: boolean
  inset: number
}) {
  const [state, setState] = useState(createBrowserLoadProgressState)
  const current = useRef(state)
  const lastFrame = useRef<number | undefined>(undefined)
  useEffect(() => {
    if (!loading && !isBrowserLoadProgressActive(current.current)) return
    let frame: number | undefined
    const advance = (now: number) => {
      const dt = lastFrame.current === undefined ? 0 : now - lastFrame.current
      const next = stepBrowserLoadProgress(
        current.current,
        { loading, reportedProgress: loadProgress, reducedMotion },
        dt,
      )
      current.current = next
      setState(next)
      if (!reducedMotion && isBrowserLoadProgressActive(next)) {
        lastFrame.current = now
        frame = requestAnimationFrame(advance)
      } else {
        lastFrame.current = undefined
      }
    }
    advance(performance.now())
    return () => {
      if (frame !== undefined) cancelAnimationFrame(frame)
    }
  }, [loading, loadProgress, reducedMotion])

  if (!isBrowserLoadProgressActive(state)) return null
  return (
    <View
      pointerEvents="none"
      accessibilityRole="progressbar"
      testID="Browser load progress"
      style={{ position: 'absolute', top: 0, left: inset, right: inset, height: 2 }}
    >
      <View
        style={{
          height: 2,
          borderRadius: 1,
          backgroundColor: color,
          opacity: state.opacity,
          transformOrigin: 'left center',
          transform: [{ scaleX: state.fill }],
        }}
      />
    </View>
  )
}
