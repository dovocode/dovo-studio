'use client'

// Adapted from Vercel AI Elements (MIT). Shared by Studio and hosted thread readers.
import { ArrowDown } from 'lucide-react'
import { StickToBottom, useStickToBottomContext } from 'use-stick-to-bottom'
import { useCallback, useLayoutEffect, type ComponentProps } from 'react'
import { cn } from './utils.js'
import { Button } from './button.js'

export function Conversation({ className, ...props }: ComponentProps<typeof StickToBottom>) {
  return (
    <StickToBottom
      className={cn('relative flex-1 overflow-y-hidden', className)}
      initial="instant"
      resize="instant"
      role="log"
      defaultChecked
      {...props}
    />
  )
}
const editableOrCompositeSelector =
  'input, textarea, select, [contenteditable="true"], [role="textbox"], [role="combobox"], [role="listbox"], [role="menu"], [role="slider"]'

function hasNestedVerticalScroller(
  target: EventTarget | null,
  viewport: HTMLElement,
  direction: 'up' | 'down',
): boolean {
  let element = target instanceof Element ? target : null
  while (element && element !== viewport) {
    const { overflowY } = getComputedStyle(element)
    if (overflowY === 'auto' || overflowY === 'scroll') {
      const maxScroll = element.scrollHeight - element.clientHeight
      if (maxScroll > 1) {
        if (direction === 'up' && element.scrollTop > 0) return true
        if (direction === 'down' && element.scrollTop < maxScroll - 1) return true
      }
    }
    element = element.parentElement
  }
  return false
}

export function ConversationContent({
  className,
  ...props
}: ComponentProps<typeof StickToBottom.Content>) {
  const { scrollRef, contentRef, state, stopScroll, scrollToBottom } = useStickToBottomContext()
  const followLayout = useCallback(() => {
    // The asynchronous follow controller otherwise paints one frame at the old offset.
    // Respect detached readers, text selection and explicit animated navigation.
    const root = scrollRef.current
    if (
      !root ||
      !state.isAtBottom ||
      state.escapedFromLock ||
      (state.animation && state.animation.behavior !== 'instant')
    )
      return
    const selection = window.getSelection()
    if (selection && !selection.isCollapsed && root.contains(selection.anchorNode)) return
    const controller = state as typeof state & {
      expectedScrollTop?: number
      expectedScrollHeight?: number
    }
    if (
      !state.animation?.ignoreEscapes &&
      controller.expectedScrollTop !== undefined &&
      controller.expectedScrollHeight !== undefined &&
      root.scrollHeight >= controller.expectedScrollHeight &&
      root.scrollTop < controller.expectedScrollTop - 2 &&
      root.scrollTop < state.targetScrollTop - 2
    ) {
      stopScroll()
      return
    }
    // Use the controller's setter so this correction cannot be mistaken for a reader gesture.
    state.scrollTop = state.calculatedTargetScrollTop
  }, [scrollRef, state, stopScroll])
  useLayoutEffect(followLayout)
  // Older turn mounts, late Markdown/image measurements and composer resizes settle before paint.
  useLayoutEffect(() => {
    const root = scrollRef.current
    const content = contentRef.current
    if (!root || !content) return
    // The scroll viewport must remain keyboard-reachable even without links or buttons.
    root.tabIndex = 0
    root.setAttribute('role', 'region')
    root.setAttribute('aria-label', 'Conversation messages')
    const observer = new ResizeObserver(followLayout)
    observer.observe(root)
    observer.observe(content)
    return () => observer.disconnect()
  }, [scrollRef, contentRef, followLayout])
  useLayoutEffect(() => {
    const viewport = scrollRef.current
    if (!viewport) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey) return
      const target = event.target
      if (
        target instanceof HTMLElement &&
        target !== viewport &&
        (target.isContentEditable || target.closest(editableOrCompositeSelector))
      )
        return
      const scrollingUp =
        ['ArrowUp', 'PageUp', 'Home'].includes(event.key) || (event.key === ' ' && event.shiftKey)
      if (scrollingUp) {
        if (!hasNestedVerticalScroller(target, viewport, 'up')) stopScroll()
        return
      }
      if (
        event.key === 'End' &&
        !event.shiftKey &&
        !hasNestedVerticalScroller(target, viewport, 'down')
      ) {
        event.preventDefault()
        viewport.scrollTo({ top: viewport.scrollTop, behavior: 'instant' })
        void scrollToBottom({ animation: 'instant', ignoreEscapes: true })
        if (viewport.clientHeight > 0) {
          state.scrollTop = state.calculatedTargetScrollTop
        }
      }
    }
    viewport.addEventListener('keydown', onKeyDown)
    return () => viewport.removeEventListener('keydown', onKeyDown)
  }, [scrollRef, state, stopScroll, scrollToBottom])
  return <StickToBottom.Content className={cn('flex flex-col gap-4 p-4', className)} {...props} />
}

export function ConversationScrollButton({
  reduceMotion,
  label,
  attention = false,
}: {
  reduceMotion?: boolean | (() => boolean)
  label?: string
  attention?: boolean
}) {
  const { isAtBottom, scrollToBottom, scrollRef, state } = useStickToBottomContext()
  return (
    !isAtBottom && (
      <Button
        aria-label="Scroll to latest message"
        aria-description={label}
        title={label}
        className={cn(
          'absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full shadow-sm',
          label ? 'h-8 gap-1.5 px-3 text-xs font-medium' : undefined,
          attention
            ? 'border-status-warning/60 text-status-warning hover:text-status-warning'
            : undefined,
        )}
        size={label ? 'sm' : 'icon'}
        variant="outline"
        onClick={() => {
          // A search/turn jump can still be animating upward. Cancel that native animation
          // before the follow controller takes over, or its scroll events can escape the lock.
          const root = scrollRef.current
          root?.scrollTo({ top: root.scrollTop, behavior: 'instant' })
          const instant =
            (typeof reduceMotion === 'function' ? reduceMotion() : reduceMotion) ??
            window.matchMedia('(prefers-reduced-motion: reduce)').matches
          void scrollToBottom({
            // Pending scroll/resize events from that jump must not cancel this explicit action.
            ignoreEscapes: true,
            animation: instant ? 'instant' : undefined,
          })
          if (instant && root && root.clientHeight > 0) {
            state.scrollTop = state.calculatedTargetScrollTop
          }
        }}
      >
        <ArrowDown className={label ? 'size-3.5' : undefined} />
        {label && <span>{label}</span>}
      </Button>
    )
  )
}
