import { reducedMotion } from '@dovo/studio-core'
import { createReadingPositionCache, readingPositionOffset } from '@dovo/protocol'
import { useApplicationState } from '@dovo/studio-core/state'
// Adapted from Vercel AI Elements (MIT), packages/elements/src/conversation.tsx.
import {
  ConversationContent as SharedConversationContent,
  ConversationScrollButton as SharedConversationScrollButton,
} from '@dovo/web-ui/conversation'
import { StickToBottom, useStickToBottomContext } from 'use-stick-to-bottom'
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type ComponentProps,
} from 'react'
import { cn } from '../../lib/utils'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../ui/tooltip'
export { Conversation } from '@dovo/web-ui/conversation'

export function ConversationContent({
  className,
  style,
  ...props
}: ComponentProps<typeof StickToBottom.Content>) {
  const ready = useContext(HistoryReady)
  const positioned = useContext(HistoryPositioned)
  return (
    <SharedConversationContent
      {...props}
      className={className}
      // Keep scroll measurements available while the initial position settles.
      style={ready && positioned ? style : { ...style, visibility: 'hidden' }}
    />
  )
}
const HistoryReady = createContext(true)
const HistoryPositioned = createContext(true)
const readingPositions = createReadingPositionCache()
/** Mount the latest content before allowing old turns to enter the render window. */
export function ConversationHistory({
  children,
  onLoadEarlier,
  onReadingHistory,
  onReady,
  active = true,
  settled = false,
  positionKey,
  navigationKey,
  followRequest,
  hasEarlier = false,
  loadingEarlier = false,
  onRestoreAnchor,
}: {
  children: ReactNode
  onLoadEarlier?: () => void
  onReadingHistory?: () => void
  onReady?: () => void
  active?: boolean
  settled?: boolean
  positionKey?: string
  navigationKey?: string
  /** Increments when the reader explicitly sends or steers from this device. */
  followRequest?: number
  hasEarlier?: boolean
  loadingEarlier?: boolean
  onRestoreAnchor?: (id: string | undefined) => void
}) {
  const { scrollToBottom, scrollRef, escapedFromLock, stopScroll, state } =
    useStickToBottomContext()
  // The content's layout effect already pins a returning reader to the latest
  // reply before paint. Only a new visit or a saved anchor needs a hidden pass.
  const [ready, setReady] = useState(
    () => !!(active && positionKey && !navigationKey && readingPositions.read(positionKey)?.atEnd),
  )
  const [positioned, setPositioned] = useState(ready)
  const restoring = useRef(false)
  const cancelRestoration = useRef<(() => void) | undefined>(undefined)
  const callbacks = useRef({
    onLoadEarlier,
    onRestoreAnchor,
    hasEarlier,
    loadingEarlier,
    navigationKey,
  })
  callbacks.current = { onLoadEarlier, onRestoreAnchor, hasEarlier, loadingEarlier, navigationKey }
  const previous = useRef({ active, settled })
  useEffect(() => {
    const before = previous.current
    previous.current = { active, settled }
    // Reopening an already mounted thread restores following just like a fresh visit.
    if (!positionKey && active && (!before.active || (before.settled && !settled))) {
      const root = scrollRef.current
      if (root && root.clientHeight > 0) {
        root.scrollTo({ top: root.scrollTop, behavior: 'instant' })
        state.scrollTop = state.calculatedTargetScrollTop
      }
      void scrollToBottom({ animation: 'instant', ignoreEscapes: true })
    }
  }, [active, settled, scrollRef, scrollToBottom, positionKey, state])
  useEffect(() => {
    if (!active) return
    if (ready) {
      onReady?.()
      return
    }
    let disposed = false
    const saved = positionKey ? readingPositions.read(positionKey) : undefined
    if (callbacks.current.navigationKey || (saved && !saved.atEnd)) {
      setReady(true)
      return
    }
    const root = scrollRef.current
    if (root && root.clientHeight > 0) {
      root.scrollTo({ top: root.scrollTop, behavior: 'instant' })
      state.scrollTop = state.calculatedTargetScrollTop
    }
    void Promise.resolve(scrollToBottom({ animation: 'instant', ignoreEscapes: true })).then(() => {
      if (disposed) return
      const currentRoot = scrollRef.current
      if (currentRoot && currentRoot.clientHeight > 0 && state.isAtBottom && !state.escapedFromLock)
        state.scrollTop = state.calculatedTargetScrollTop
      setReady(true)
    })
    return () => {
      disposed = true
    }
  }, [active, ready, positionKey, scrollRef, scrollToBottom, onReady, state])
  useLayoutEffect(() => {
    if (!ready || !active) return
    const root = scrollRef.current
    if (!root) return
    const saved = positionKey ? readingPositions.read(positionKey) : undefined
    let cancelled = false
    let frame: number | undefined
    let captureFrame: number | undefined
    let attempts = 0
    let stable = 0
    let loadedEarlierForRestore = false
    const navigation = callbacks.current.navigationKey
    const snapToBottom = () => {
      root.scrollTo({ top: root.scrollTop, behavior: 'instant' })
      if (root.clientHeight > 0) state.scrollTop = state.calculatedTargetScrollTop
      void scrollToBottom({ animation: 'instant', ignoreEscapes: true })
    }
    const finish = () => {
      if (cancelled) return
      cancelled = true
      restoring.current = false
      if (frame !== undefined) cancelAnimationFrame(frame)
      callbacks.current.onRestoreAnchor?.(undefined)
      setPositioned(true)
    }
    cancelRestoration.current = finish
    restoring.current = !!saved && !saved.atEnd && !navigation
    setPositioned(!restoring.current)
    const capture = () => {
      if (!positionKey || restoring.current) return
      // Following the latest reply needs no pixel offset. Reading layout during
      // unmount would force the outgoing thread to reflow before it disappears.
      if (state.isAtBottom && !state.escapedFromLock) {
        readingPositions.remember(positionKey, { anchorOffset: 0, scrollOffset: 0, atEnd: true })
        return
      }
      if (!root.getClientRects().length || root.clientHeight <= 0) return
      const nearEnd = root.scrollHeight - root.clientHeight - root.scrollTop <= 80
      if (nearEnd) {
        readingPositions.remember(positionKey, {
          anchorOffset: 0,
          scrollOffset: root.scrollTop,
          atEnd: true,
        })
        return
      }
      const top = root.getBoundingClientRect().top
      const anchors = root.querySelectorAll<HTMLElement>('[data-conversation-anchor]')
      let start = 0
      let end = anchors.length
      while (start < end) {
        const middle = (start + end) >>> 1
        if (anchors[middle].getBoundingClientRect().bottom <= top) start = middle + 1
        else end = middle
      }
      const anchor = anchors[start]
      if (!anchor && root.scrollTop <= 0) return
      readingPositions.remember(positionKey, {
        anchorId: anchor?.id,
        anchorOffset: anchor ? anchor.getBoundingClientRect().top - top : 0,
        scrollOffset: root.scrollTop,
        atEnd: false,
      })
    }
    const captureLater = () => {
      if (captureFrame !== undefined) return
      captureFrame = requestAnimationFrame(() => {
        captureFrame = undefined
        capture()
      })
    }
    const restore = () => {
      frame = undefined
      if (cancelled || !saved || !restoring.current) return
      if (callbacks.current.navigationKey !== navigation) {
        finish()
        return
      }
      const anchor = saved.anchorId ? document.getElementById(saved.anchorId) : null
      if (!anchor || !root.contains(anchor)) {
        if (callbacks.current.hasEarlier) {
          if (!callbacks.current.loadingEarlier) {
            loadedEarlierForRestore = true
            callbacks.current.onLoadEarlier?.()
          }
          return
        }
        if (saved.anchorId && (loadedEarlierForRestore || saved.scrollOffset <= 0)) {
          // The saved turn no longer exists (e.g. regrouped or compacted). After paging
          // earlier history, its old pixel offset points near the top; return to latest.
          finish()
          snapToBottom()
          if (positionKey)
            readingPositions.remember(positionKey, {
              anchorOffset: 0,
              scrollOffset: root.scrollTop,
              atEnd: true,
            })
          return
        }
        root.scrollTop = saved.scrollOffset
        finish()
        return
      }
      const measured = anchor.getBoundingClientRect().top - root.getBoundingClientRect().top
      const desired = readingPositionOffset(root.scrollTop, measured, saved.anchorOffset)
      attempts++
      if (Math.abs(desired - root.scrollTop) > 1) {
        stable = 0
        root.scrollTop = desired
      } else stable++
      if (stable >= 3 || attempts >= 60) {
        finish()
        return
      }
      frame = requestAnimationFrame(restore)
    }
    const schedule = () => {
      if (restoring.current && !cancelled && frame === undefined)
        frame = requestAnimationFrame(restore)
    }
    const navigate = () => {
      if (restoring.current) finish()
    }
    const events = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const
    const interactionRoot = root.parentElement ?? root
    for (const event of events) interactionRoot.addEventListener(event, navigate, { passive: true })
    root.addEventListener('scroll', captureLater, { passive: true })
    const observer = new MutationObserver(schedule)
    observer.observe(root, { childList: true, subtree: true })
    if (restoring.current) {
      stopScroll()
      callbacks.current.onRestoreAnchor?.(saved?.anchorId)
      schedule()
    } else if (navigation) stopScroll()
    // Page Up can detach the focused viewport before the first frame settles.
    // Ignore residual wheel momentum from the previously open thread.
    else if (!state.escapedFromLock || document.activeElement !== root) snapToBottom()
    return () => {
      capture()
      cancelled = true
      restoring.current = false
      if (frame !== undefined) cancelAnimationFrame(frame)
      if (captureFrame !== undefined) cancelAnimationFrame(captureFrame)
      observer.disconnect()
      if (cancelRestoration.current === finish) cancelRestoration.current = undefined
      for (const event of events) interactionRoot.removeEventListener(event, navigate)
      root.removeEventListener('scroll', captureLater)
    }
  }, [ready, active, positionKey, scrollRef, stopScroll, scrollToBottom, state])
  useLayoutEffect(() => {
    if (navigationKey) cancelRestoration.current?.()
  }, [navigationKey])
  const previousFollow = useRef({ key: positionKey, value: followRequest })
  useLayoutEffect(() => {
    const before = previousFollow.current
    previousFollow.current = { key: positionKey, value: followRequest }
    // Only an explicit local send/steer leaves a manually scrolled reading position.
    if (before.key !== positionKey || before.value === followRequest || !followRequest) return
    cancelRestoration.current?.()
    const root = scrollRef.current
    root?.scrollTo({ top: root.scrollTop, behavior: 'instant' })
    void scrollToBottom({ animation: 'instant', ignoreEscapes: true })
    if (root) {
      state.scrollTop = state.calculatedTargetScrollTop
      if (positionKey)
        readingPositions.remember(positionKey, {
          anchorOffset: 0,
          scrollOffset: root.scrollTop,
          atEnd: true,
        })
    }
  }, [positionKey, followRequest, scrollRef, scrollToBottom, state])
  useEffect(() => {
    const root = scrollRef.current
    if (!escapedFromLock || !onReadingHistory || !root) return
    const reading = () => {
      if (root.scrollHeight - root.clientHeight - root.scrollTop > 120) onReadingHistory()
    }
    root.addEventListener('scroll', reading, { passive: true })
    reading()
    return () => root.removeEventListener('scroll', reading)
  }, [escapedFromLock, onReadingHistory, scrollRef])
  useEffect(() => {
    const root = scrollRef.current
    if (!ready || !active || !positioned || !onLoadEarlier || !root) return
    const loadNearStart = (fromScroll: boolean) => {
      if (restoring.current || root.clientHeight <= 0 || state.animation?.ignoreEscapes) return
      if (
        !fromScroll &&
        state.isAtBottom &&
        !state.escapedFromLock &&
        root.scrollHeight > root.clientHeight
      )
        return
      if (root.scrollTop <= 800) onLoadEarlier()
    }
    const onScroll = () => loadNearStart(true)
    root.addEventListener('scroll', onScroll, { passive: true })
    loadNearStart(false)
    return () => root.removeEventListener('scroll', onScroll)
  }, [ready, active, positioned, onLoadEarlier, scrollRef, state])
  return (
    <HistoryReady.Provider value={ready}>
      <HistoryPositioned.Provider value={positioned}>{children}</HistoryPositioned.Provider>
    </HistoryReady.Provider>
  )
}
export function useConversationHistory() {
  const ready = useContext(HistoryReady)
  const { scrollRef, isAtBottom } = useStickToBottomContext()
  return { ready, scrollRef, isAtBottom }
}

export function ConversationScrollButton({
  label,
  attention = false,
  newReplySignal,
  newReplyLabel,
}: {
  label?: string
  attention?: boolean
  newReplySignal?: string
  newReplyLabel?: string
} = {}) {
  const { isAtBottom } = useStickToBottomContext()
  const [hasNewReply, setHasNewReply] = useState(false)
  const seenSignalRef = useRef(newReplySignal)
  useEffect(() => {
    if (isAtBottom) {
      seenSignalRef.current = newReplySignal
      setHasNewReply(false)
      return
    }
    if (newReplySignal && newReplySignal !== seenSignalRef.current) {
      setHasNewReply(true)
    }
  }, [isAtBottom, newReplySignal])
  const effectiveLabel = attention ? label : hasNewReply && newReplyLabel ? newReplyLabel : label
  return (
    <SharedConversationScrollButton
      reduceMotion={reducedMotion()}
      label={effectiveLabel}
      attention={attention}
    />
  )
}

// Kept inside the conversation context so jumping also suspends automatic following.
export function ConversationRail({
  items,
}: {
  items: Array<{
    id: string
    label: string
    preview?: string
    status?: 'waiting' | 'running' | 'completed' | 'failed' | 'cancelled'
  }>
}) {
  const { scrollRef, contentRef, stopScroll } = useStickToBottomContext()
  const [hovered, setHovered] = useApplicationState<string | null>(null)
  const hoverIndex = items.findIndex((item) => item.id === hovered)
  const [visible, setVisible] = useApplicationState<Set<string>>(new Set())
  const cancelJump = useRef<(() => void) | undefined>(undefined)
  const observedIds = JSON.stringify(items.map((item) => item.id))
  useEffect(() => () => cancelJump.current?.(), [observedIds])
  useEffect(() => {
    const ids: string[] = JSON.parse(observedIds)
    const root = scrollRef.current
    if (!root) return
    const observer = new IntersectionObserver(
      (entries) => {
        setVisible((previous) => {
          const next = new Set(previous)
          for (const entry of entries) {
            if (entry.isIntersecting) next.add(entry.target.id)
            else next.delete(entry.target.id)
          }
          return next.size === previous.size && [...next].every((id) => previous.has(id))
            ? previous
            : next
        })
      },
      {
        root,
        threshold: 0,
      },
    )
    for (const id of ids) {
      const element = document.getElementById(id)
      if (element && root.contains(element)) observer.observe(element)
    }
    return () => observer.disconnect()
  }, [observedIds, scrollRef])
  // A single turn has nowhere to jump; its lone marker reads as a rendering glitch.
  if (items.length < 2) return null
  return (
    <TooltipProvider delayDuration={100}>
      <nav
        aria-label="Conversation turns"
        onPointerLeave={() => setHovered(null)}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && hovered !== null) {
            event.preventDefault()
            setHovered(null)
          }
        }}
        className="absolute bottom-6 left-0 top-6 hidden w-12 flex-col items-start justify-center overflow-visible py-1 md:flex"
      >
        {items.map((item, index) => (
          <div key={item.id} className="relative min-h-0 max-h-6 w-12 flex-1">
            <button
              type="button"
              onPointerEnter={() => setHovered(item.id)}
              onPointerLeave={() => setHovered((current) => (current === item.id ? null : current))}
              onFocus={() => setHovered(item.id)}
              onBlur={() => setHovered((current) => (current === item.id ? null : current))}
              aria-label={`Jump to turn ${index + 1}: ${item.label}`}
              aria-current={visible.has(item.id) ? 'location' : undefined}
              className="group flex h-full w-full items-center justify-start pl-3 rounded-sm outline-none focus-visible:ring-1 focus-visible:ring-ring"
              onClick={() => {
                setHovered(null)
                const root = scrollRef.current
                const target = document.getElementById(item.id)
                if (!root || !target || !root.contains(target)) return
                cancelJump.current?.()
                stopScroll()
                let frame: number | undefined
                let quietFrame: number | undefined
                let resize: ResizeObserver | undefined
                let mutations: MutationObserver | undefined
                const interactionRoot = root.ownerDocument
                const events = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const
                const cancel = () => {
                  if (frame !== undefined) cancelAnimationFrame(frame)
                  if (quietFrame !== undefined) cancelAnimationFrame(quietFrame)
                  resize?.disconnect()
                  mutations?.disconnect()
                  root.removeEventListener('scroll', stopScroll)
                  root.removeEventListener('scrollend', settle)
                  for (const event of events) interactionRoot.removeEventListener(event, cancel)
                  if (cancelJump.current === cancel) cancelJump.current = undefined
                }
                const offset = () =>
                  target.getBoundingClientRect().top - root.getBoundingClientRect().top - 16
                const correct = () => {
                  frame = undefined
                  if (
                    !target.isConnected ||
                    !root.contains(target) ||
                    !root.getClientRects().length
                  ) {
                    cancel()
                    return
                  }
                  // Deferred turns acquire their real height during a long jump. Once the
                  // animation ends, settle this anchor through those layout changes.
                  const delta = offset()
                  if (Math.abs(delta) > 1) {
                    root.scrollTo({ top: root.scrollTop + delta, behavior: 'instant' })
                  }
                  // Observers schedule another correction if this scroll mounts more turns.
                  // A quiet layout frame ends the correction rather than retaining a lock.
                  quietFrame = requestAnimationFrame(cancel)
                }
                const schedule = () => {
                  if (quietFrame !== undefined) cancelAnimationFrame(quietFrame)
                  if (frame === undefined) frame = requestAnimationFrame(correct)
                }
                const settle = () => {
                  root.removeEventListener('scrollend', settle)
                  const content = contentRef.current
                  if (content) {
                    resize = new ResizeObserver(schedule)
                    resize.observe(content)
                    resize.observe(root)
                    mutations = new MutationObserver(schedule)
                    mutations.observe(content, { childList: true, subtree: true })
                  }
                  schedule()
                }
                cancelJump.current = cancel
                // Deferred layout can move the viewport down during an upward jump.
                // Keep following paused until this navigation settles or the reader acts.
                root.addEventListener('scroll', stopScroll, { passive: true })
                for (const event of events)
                  interactionRoot.addEventListener(event, cancel, { passive: true })
                const instant = reducedMotion()
                const top = Math.max(
                  0,
                  Math.min(root.scrollHeight - root.clientHeight, root.scrollTop + offset()),
                )
                const unchanged = Math.abs(top - root.scrollTop) <= 1
                // An already aligned or clamped jump has no scrolling or layout to settle.
                if (unchanged) {
                  cancel()
                  return
                }
                if (!instant) root.addEventListener('scrollend', settle, { once: true })
                root.scrollTo({
                  top,
                  behavior: instant ? 'instant' : 'smooth',
                })
                if (instant) settle()
              }}
            >
              <span
                style={{
                  width:
                    hoverIndex < 0
                      ? 8
                      : Math.abs(index - hoverIndex) === 0
                        ? 24
                        : Math.abs(index - hoverIndex) === 1
                          ? 16
                          : Math.abs(index - hoverIndex) === 2
                            ? 12
                            : 8,
                }}
                className={cn(
                  'h-[2px] rounded-full transition-[width,background-color] duration-150 ease-out group-hover:bg-foreground group-focus-visible:bg-foreground motion-reduce:transition-none',
                  visible.has(item.id) ? 'bg-foreground/90' : 'bg-muted-foreground/30',
                )}
              />
            </button>
            {hovered === item.id && (
              <Tooltip open disableHoverableContent>
                <TooltipTrigger asChild>
                  <span aria-hidden="true" className="pointer-events-none absolute inset-0" />
                </TooltipTrigger>
                <TooltipContent
                  side="right"
                  sideOffset={10}
                  collisionPadding={12}
                  className="studio-menu-surface pointer-events-none w-80 max-w-[calc(100vw-5rem)] rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] px-3 py-3 text-left text-sm leading-5"
                >
                  <p className="line-clamp-2 break-words font-medium">{item.label}</p>
                  {item.preview && (
                    <p className="mt-1.5 line-clamp-3 break-words text-muted-foreground">
                      {item.preview}
                    </p>
                  )}
                </TooltipContent>
              </Tooltip>
            )}
          </div>
        ))}
      </nav>
    </TooltipProvider>
  )
}
