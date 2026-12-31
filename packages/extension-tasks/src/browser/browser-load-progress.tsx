import { useEffect, useRef } from 'react'
import {
  createBrowserLoadProgressState,
  isBrowserLoadProgressActive,
  stepBrowserLoadProgress,
} from '@dovo/protocol'
import { reducedMotion } from '@dovo/studio-core/preferences'

/**
 * A hairline along the bottom edge of its positioned parent. Give it the tab as `key`, so one
 * tab never finishes another tab's animation. Without `progress` it advances on its own.
 */
export function BrowserLoadProgress({
  loading,
  progress,
}: {
  loading: boolean
  progress?: number
}) {
  const bar = useRef<SVGRectElement>(null)
  const animation = useRef(createBrowserLoadProgressState())
  useEffect(() => {
    const input = { loading, reportedProgress: progress, reducedMotion: reducedMotion() }
    let previous = performance.now()
    let frame: number | undefined
    const advance = (now: number) => {
      animation.current = stepBrowserLoadProgress(animation.current, input, now - previous)
      previous = now
      // The native page follows every style change in this pane. SVG attributes do not move it.
      bar.current?.setAttribute('width', String(animation.current.fill))
      bar.current?.setAttribute('opacity', String(animation.current.opacity))
      frame = isBrowserLoadProgressActive(animation.current)
        ? requestAnimationFrame(advance)
        : undefined
    }
    if (loading || isBrowserLoadProgressActive(animation.current))
      frame = requestAnimationFrame(advance)
    return () => {
      if (frame !== undefined) cancelAnimationFrame(frame)
    }
  }, [loading, progress])
  return (
    <svg
      data-browser-load-progress
      role={loading ? 'progressbar' : undefined}
      aria-label={loading ? 'Page loading' : undefined}
      aria-hidden={loading ? undefined : true}
      width="100%"
      height="2"
      viewBox="0 0 1 1"
      preserveAspectRatio="none"
      className="pointer-events-none absolute inset-x-0 bottom-0 text-primary"
    >
      <rect ref={bar} width="0" height="1" opacity="0" fill="currentColor" />
    </svg>
  )
}
