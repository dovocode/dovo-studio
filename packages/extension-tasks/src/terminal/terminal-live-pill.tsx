import { useEffect, useState, type RefObject } from 'react'
import { ArrowDown } from 'lucide-react'
import type { TerminalViewport } from '@dovo/terminal'

const NEW_OUTPUT_MS = 1500

export type ViewportListener = (viewport: TerminalViewport) => void

/** A view that the user scrolled away from the live output. */
export type ScrolledView = {
  linesBelow: number
  /** Where the program writes. Scrolling leaves it alone and nearly all output moves it. */
  liveCursor: string
}

export function scrolledView(viewport: TerminalViewport): ScrolledView | undefined {
  const { altScreen, cursor, history, top } = viewport
  const linesBelow = viewport.linesFromBottom ?? history - top
  if (altScreen || linesBelow <= 0) return undefined
  return { linesBelow, liveCursor: `${top + cursor.y}:${cursor.x}` }
}

/** Listens to the viewport itself, so output redraws this button and not the whole session. */
export function TerminalLivePill({
  viewportListener,
  onJump,
}: {
  viewportListener: RefObject<ViewportListener | undefined>
  onJump: () => void
}) {
  const [view, setView] = useState<ScrolledView>()
  const [newOutput, setNewOutput] = useState(false)
  useEffect(() => {
    let previous: ScrolledView | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    viewportListener.current = (viewport) => {
      const next = scrolledView(viewport)
      if (previous && next && previous.liveCursor !== next.liveCursor) {
        setNewOutput(true)
        clearTimeout(timer)
        timer = setTimeout(() => setNewOutput(false), NEW_OUTPUT_MS)
      }
      previous = next
      setView(next)
    }
    return () => {
      viewportListener.current = undefined
      clearTimeout(timer)
    }
  }, [viewportListener])
  return view && <LivePillButton view={view} newOutput={newOutput} onJump={onJump} />
}

export function LivePillButton({
  view,
  newOutput,
  onJump,
}: {
  view: ScrolledView
  newOutput: boolean
  onJump: () => void
}) {
  const lines = `${view.linesBelow.toLocaleString()} ${view.linesBelow === 1 ? 'line' : 'lines'}`
  return (
    <button
      type="button"
      aria-label={`Jump to live output, ${lines} below`}
      data-new-output={newOutput || undefined}
      onClick={onJump}
      className="absolute bottom-3 right-4 z-10 inline-flex items-center gap-1.5 rounded-full border border-border-hairline bg-surface-l4 px-2.5 py-1 text-micro font-medium text-ink-primary shadow-[var(--skin-shadow-elevation-2)] hover:border-primary/60 focus-visible:outline-2 focus-visible:outline-primary"
    >
      <ArrowDown aria-hidden className="size-3" />
      Live
      <span className="tabular-nums text-muted-foreground">{lines}</span>
      <span
        aria-hidden
        className={
          newOutput
            ? 'size-1.5 rounded-full bg-primary motion-safe:animate-pulse'
            : 'size-1.5 rounded-full bg-muted-foreground/40'
        }
      />
    </button>
  )
}
