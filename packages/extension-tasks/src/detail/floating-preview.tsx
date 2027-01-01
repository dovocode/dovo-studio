import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import { Grip, Globe, Maximize2, Minimize2, PanelRight, PictureInPicture2, X } from 'lucide-react'
import { cn, IconButton } from '@dovo/studio-ui'
import {
  notifyNativeBrowserLayout,
  updateNativeBrowserPreviewElement,
} from '../browser/native-browser-layout'
import { boundFrame, snapFrame, type Frame, type Viewport } from './preview-frame'

export type PreviewPlacement = 'inline' | 'floating' | 'expanded'
const windowViewport = (): Viewport => ({
  width: window.innerWidth,
  height: window.innerHeight,
  top:
    8 +
    (parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue('--studio-window-top-inset'),
    ) || 0),
})
const initialFrame = (centered: boolean, viewport?: Viewport): Frame => {
  if (typeof window === 'undefined') return { x: 8, y: 8, width: 460, height: 380 }
  viewport ??= windowViewport()
  const width = Math.min(1120, viewport.width * 0.85)
  const height = Math.min(800, (viewport.height - viewport.top + 8) * 0.85)
  return boundFrame(
    centered
      ? {
          x: (viewport.width - width) / 2,
          y: (viewport.height + viewport.top - 8 - height) / 2,
          width,
          height,
        }
      : { x: viewport.width - 480, y: viewport.height - 420, width: 460, height: 380 },
    viewport,
  )
}

/** Keep the same preview mounted when moving it between the thread and floating view. */
export function FloatingPreview({
  title,
  displayTitle = title,
  minimalFrame = false,
  placement,
  onPlacementChange,
  onClose,
  actions,
  children,
  inlineClassName = 'h-96',
  returnLabel = 'Return to thread',
  expandedReturnPlacement = 'inline',
  hideInlineHeader = false,
  startCentered = false,
  contained = false,
  topLayer = false,
  dockOnEscape = true,
  savedFrame,
}: {
  title: string
  displayTitle?: string
  minimalFrame?: boolean
  placement: PreviewPlacement
  onPlacementChange: (placement: PreviewPlacement) => void
  onClose?: () => void
  actions?: ReactNode
  children: ReactNode
  inlineClassName?: string
  returnLabel?: string
  expandedReturnPlacement?: 'inline' | 'floating'
  hideInlineHeader?: boolean
  startCentered?: boolean
  contained?: boolean
  topLayer?: boolean
  /** Escape returns a floating preview to its thread. An expanded one always contracts. */
  dockOnEscape?: boolean
  /** Position shared with the preview that replaces this one. */
  savedFrame?: { current?: Frame }
}) {
  const section = useRef<HTMLElement>(null)
  const detachedLayer = topLayer && !contained && placement !== 'inline'
  useLayoutEffect(() => {
    const element = section.current
    if (!element || !detachedLayer) return
    // The top layer escapes message clipping without moving or remounting the live iframe.
    element.showPopover()
    return () => {
      if (element.matches(':popover-open')) element.hidePopover()
    }
  }, [detachedLayer])
  const customized = useRef(false)
  const viewport = useCallback((): Viewport => {
    const parent = contained ? section.current?.parentElement : null
    return parent
      ? { width: parent.clientWidth, height: parent.clientHeight, top: 8 }
      : windowViewport()
  }, [contained])
  const constrain = (value: Frame) => boundFrame(value, viewport())
  const [frame, setFrame] = useState<Frame>(
    () => savedFrame?.current ?? initialFrame(startCentered),
  )
  const liveFrame = useRef(frame)
  useLayoutEffect(() => {
    customized.current = false
    const next = savedFrame?.current
      ? boundFrame(savedFrame.current, viewport())
      : initialFrame(startCentered, viewport())
    liveFrame.current = next
    setFrame(next)
    const resized = () =>
      setFrame((value) => {
        const updated =
          startCentered && !customized.current
            ? initialFrame(true, viewport())
            : boundFrame(value, viewport())
        if (!gesture.current) liveFrame.current = updated
        return updated
      })
    const parent = contained ? section.current?.parentElement : null
    const observer = parent ? new ResizeObserver(resized) : null
    if (parent) observer?.observe(parent)
    window.addEventListener('resize', resized)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', resized)
    }
  }, [startCentered, contained, viewport, savedFrame])
  useEffect(() => {
    if (savedFrame && customized.current) savedFrame.current = frame
  }, [savedFrame, frame])
  const [dragging, setDragging] = useState(false)
  const gesture = useRef<{
    mode: 'move' | 'resize'
    x: number
    y: number
    frame: Frame
    viewport: Viewport
  } | null>(null)
  const pendingFrame = useRef<Frame | null>(null)
  const dragRaf = useRef<number | undefined>(undefined)
  if (!gesture.current) liveFrame.current = frame
  useEffect(
    () => () => {
      if (dragRaf.current !== undefined) cancelAnimationFrame(dragRaf.current)
    },
    [],
  )
  const applyFrameToElement = useCallback((next: Frame, resized: boolean) => {
    liveFrame.current = next
    const element = section.current
    if (!element) return
    updateNativeBrowserPreviewElement(element, () => {
      element.style.left = `${next.x}px`
      element.style.top = `${next.y}px`
      if (resized) {
        element.style.width = `${next.width}px`
        element.style.height = `${next.height}px`
      }
    })
  }, [])
  const startGesture = (mode: 'move' | 'resize', event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.currentTarget.focus()
    event.currentTarget.setPointerCapture(event.pointerId)
    customized.current = true
    const startViewport = viewport()
    const startFrame = boundFrame(liveFrame.current, startViewport)
    liveFrame.current = startFrame
    gesture.current = {
      mode,
      x: event.clientX,
      y: event.clientY,
      frame: startFrame,
      viewport: startViewport,
    }
    pendingFrame.current = null
    const element = section.current
    if (element && element.dataset.previewDragging !== 'true') {
      element.dataset.previewDragging = 'true'
      notifyNativeBrowserLayout()
    }
    setDragging(true)
  }
  const moveGesture = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const start = gesture.current
    if (!start || !event.currentTarget.hasPointerCapture(event.pointerId)) return
    const dx = event.clientX - start.x
    const dy = event.clientY - start.y
    pendingFrame.current =
      start.mode === 'move'
        ? boundFrame(
            { ...start.frame, x: start.frame.x + dx, y: start.frame.y + dy },
            start.viewport,
          )
        : boundFrame(
            {
              ...start.frame,
              width: Math.min(start.viewport.width - start.frame.x - 8, start.frame.width + dx),
              height: Math.min(start.viewport.height - start.frame.y - 8, start.frame.height + dy),
            },
            start.viewport,
          )
    if (dragRaf.current === undefined) {
      dragRaf.current = requestAnimationFrame(() => {
        dragRaf.current = undefined
        const latest = pendingFrame.current
        const active = gesture.current
        if (!latest || !active) return
        pendingFrame.current = null
        applyFrameToElement(latest, active.mode === 'resize')
      })
    }
  }
  const finishGesture = () => {
    const active = gesture.current
    if (!active) return
    if (dragRaf.current !== undefined) {
      cancelAnimationFrame(dragRaf.current)
      dragRaf.current = undefined
    }
    const latest = pendingFrame.current
    pendingFrame.current = null
    if (latest)
      applyFrameToElement(
        active.mode === 'move' ? snapFrame(latest, active.viewport) : latest,
        active.mode === 'resize',
      )
    gesture.current = null
    const element = section.current
    if (element) delete element.dataset.previewDragging
    setFrame(liveFrame.current)
    setDragging(false)
  }
  const releaseGesture = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId)
    else finishGesture()
  }
  const floating = placement === 'floating'
  const displayFrame = gesture.current ? liveFrame.current : frame
  return (
    <section
      ref={section}
      popover={detachedLayer ? 'manual' : undefined}
      aria-label={hideInlineHeader && placement === 'inline' ? undefined : `${title} preview`}
      data-preview-dragging={dragging ? true : undefined}
      data-preview-overlay={placement !== 'inline' ? true : undefined}
      className={cn(
        'flex min-h-0 min-w-0 flex-col',
        hideInlineHeader && placement === 'inline' ? 'bg-transparent' : 'bg-background',
        placement !== 'inline' &&
          'rounded-[var(--radius-overlay)] border border-border-hairline shadow-[var(--skin-shadow-elevation-3)]',
        placement === 'inline'
          ? inlineClassName
          : placement === 'expanded'
            ? cn(
                contained ? 'absolute inset-2' : 'studio-preview-expanded fixed inset-x-2 bottom-2',
                'z-50',
              )
            : cn(contained ? 'absolute' : 'fixed', 'z-40'),
      )}
      style={{
        ...(detachedLayer && {
          margin: 0,
          padding: 0,
          width: 'auto',
          height: 'auto',
          overflow: 'visible',
          color: 'inherit',
        }),
        ...(floating && {
          left: displayFrame.x,
          top: displayFrame.y,
          width: displayFrame.width,
          height: displayFrame.height,
        }),
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || placement === 'inline') return
        event.stopPropagation()
        if (dockOnEscape) onPlacementChange('inline')
        else if (placement === 'expanded') onPlacementChange(expandedReturnPlacement)
      }}
    >
      <header
        className={
          hideInlineHeader && placement === 'inline'
            ? 'hidden'
            : cn(
                'studio-thread-tools-header flex shrink-0 items-center gap-2 rounded-t-[inherit] border-b bg-background px-3',
                minimalFrame ? 'h-9' : 'h-12',
              )
        }
      >
        {floating && (
          <button
            type="button"
            aria-label={`Move ${title} preview`}
            title="Drag to move; use arrow keys when focused"
            className={cn(
              'flex h-7 cursor-move touch-none items-center rounded text-muted-foreground focus-visible:outline-2 focus-visible:outline-primary',
              minimalFrame
                ? 'min-w-0 flex-1 gap-2 px-1 text-left text-xs'
                : 'w-7 shrink-0 justify-center hover:bg-accent',
            )}
            onPointerDown={(event) => startGesture('move', event)}
            onPointerMove={moveGesture}
            onPointerUp={releaseGesture}
            onLostPointerCapture={finishGesture}
            onKeyDown={(event) => {
              const step = event.shiftKey ? 50 : 10
              const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0
              const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0
              if (!dx && !dy) return
              event.preventDefault()
              customized.current = true
              setFrame((value) => constrain({ ...value, x: value.x + dx, y: value.y + dy }))
            }}
          >
            {minimalFrame ? (
              <span className="truncate text-foreground" title={displayTitle}>
                {displayTitle}
              </span>
            ) : (
              <Grip size={14} />
            )}
          </button>
        )}
        {!(minimalFrame && floating) && (
          <>
            {title === 'Browser' && (
              <Globe size={16} className="shrink-0 text-muted-foreground" aria-hidden />
            )}
            <span
              className="min-w-0 flex-1 truncate px-1 text-xs font-medium text-foreground"
              title={displayTitle}
            >
              {displayTitle}
            </span>
          </>
        )}
        {actions}
        {!minimalFrame && (
          <IconButton
            label={placement === 'floating' ? returnLabel : 'Float preview'}
            className="size-7 shrink-0"
            onClick={() => onPlacementChange(floating ? 'inline' : 'floating')}
          >
            {floating ? <PanelRight size={14} /> : <PictureInPicture2 size={14} />}
          </IconButton>
        )}
        <IconButton
          label={
            placement === 'expanded'
              ? expandedReturnPlacement === 'floating'
                ? 'Contract preview'
                : returnLabel
              : 'Expand preview'
          }
          className="size-7 shrink-0"
          onClick={() =>
            onPlacementChange(placement === 'expanded' ? expandedReturnPlacement : 'expanded')
          }
        >
          {placement === 'expanded' ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
        </IconButton>
        {onClose && (
          <IconButton
            label="Close preview"
            className="size-7 shrink-0 hover:bg-destructive/10 hover:text-destructive"
            onClick={onClose}
          >
            <X size={14} />
          </IconButton>
        )}
      </header>
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-b-[inherit]">
        {children}
        {dragging && <div className="absolute inset-0 z-50" aria-hidden />}
      </div>
      {floating && (
        <button
          type="button"
          aria-label={`Resize ${title} preview`}
          title="Drag to resize; use arrow keys when focused"
          className="absolute bottom-0 right-0 z-50 flex size-6 cursor-nwse-resize touch-none items-center justify-center rounded-br-xl text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary"
          onPointerDown={(event) => startGesture('resize', event)}
          onPointerMove={moveGesture}
          onPointerUp={releaseGesture}
          onLostPointerCapture={finishGesture}
          onKeyDown={(event) => {
            const step = event.shiftKey ? 50 : 10
            const dw = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0
            const dh = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0
            if (!dw && !dh) return
            event.preventDefault()
            customized.current = true
            setFrame((value) =>
              constrain({ ...value, width: value.width + dw, height: value.height + dh }),
            )
          }}
        >
          <span aria-hidden>◢</span>
        </button>
      )}
    </section>
  )
}
