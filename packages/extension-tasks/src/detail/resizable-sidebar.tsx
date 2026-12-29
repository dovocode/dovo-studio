import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
} from 'react'
import { defaultAppPreferences, readAppPreferences, updateAppPreferences } from '@dovo/studio-core'
import { useApplicationState } from '@dovo/studio-core/state'
import { cn } from '@dovo/studio-ui'
type WidthPreference =
  | 'browserSidebarWidth'
  | 'threadListWidth'
  | 'toolsSidebarWidth'
  | 'viewerSidebarWidth'
  | 'diffFilesSidebarWidth'
  | 'projectFilesSidebarWidth'

export const DEFAULT_MIN_PANE_WIDTH = 180
export const DEFAULT_MIN_CHAT_WIDTH = 640

export interface SidebarLayoutInput {
  preferredWidth: number
  rememberedNarrowWidth: number | null
  containerWidth: number | null
  maxFraction: number
  maxWidth: number
  reservedWidth?: number
  minPrimaryWidth?: number
  minPaneWidth?: number
}

export interface SidebarLayoutResult {
  minimum: number
  maximum: number
  visibleWidth: number
  rememberedNarrowWidth: number | null
  shouldCollapse: boolean
}

/**
 * Compute sidebar bounds while protecting the primary chat pane when space allows.
 * Once a narrower window constrains the pane, retain that narrower width for this window
 * until the user explicitly resizes or restores it.
 */
export function computeSidebarLayout({
  preferredWidth,
  rememberedNarrowWidth,
  containerWidth,
  maxFraction,
  maxWidth,
  reservedWidth = 0,
  minPrimaryWidth,
  minPaneWidth = DEFAULT_MIN_PANE_WIDTH,
}: SidebarLayoutInput): SidebarLayoutResult {
  if (containerWidth === null) {
    const maximum = Math.max(0, maxWidth)
    const minimum = Math.min(minPaneWidth, maximum)
    const target = rememberedNarrowWidth ?? preferredWidth
    const visibleWidth = Math.max(minimum, Math.min(maximum, target))
    return {
      minimum,
      maximum,
      visibleWidth,
      rememberedNarrowWidth,
      shouldCollapse: false,
    }
  }
  const available = Math.max(0, containerWidth - reservedWidth)
  const fractionMaximum = Math.max(0, containerWidth * maxFraction - reservedWidth)
  const primaryCap =
    minPrimaryWidth !== undefined ? Math.max(0, available - minPrimaryWidth) : Infinity
  const bothFit = minPrimaryWidth === undefined || available >= minPrimaryWidth + minPaneWidth
  const effectiveCap =
    minPrimaryWidth !== undefined && bothFit
      ? Math.min(maxWidth, fractionMaximum, primaryCap)
      : Math.min(maxWidth, fractionMaximum)
  const maximum = Math.max(0, effectiveCap)
  const minimum = Math.min(minPaneWidth, maximum)
  const target = rememberedNarrowWidth ?? preferredWidth
  const visibleWidth = Math.max(minimum, Math.min(maximum, target))
  const nextRememberedNarrowWidth =
    minPrimaryWidth !== undefined && bothFit && visibleWidth < target
      ? visibleWidth
      : rememberedNarrowWidth
  return {
    minimum,
    maximum,
    visibleWidth,
    rememberedNarrowWidth: nextRememberedNarrowWidth,
    shouldCollapse: minPrimaryWidth !== undefined && containerWidth > 0 && !bothFit,
  }
}

export function ResizableSidebar({
  preference,
  side,
  label,
  maxFraction,
  maxWidth,
  savedWidth,
  onWidthCommit,
  reservedWidth = 0,
  minPrimaryWidth,
  onAutoCollapse,
  resizable = true,
  as: Element = 'aside',
  className,
  children,
  ...props
}: ComponentPropsWithoutRef<'aside'> & {
  preference: WidthPreference
  side: 'left' | 'right'
  label: string
  maxFraction: number
  maxWidth: number
  savedWidth?: number
  onWidthCommit?: (width: number) => void
  reservedWidth?: number
  /** Minimum width reserved for the adjacent primary pane (e.g. 640 px chat) when space allows. */
  minPrimaryWidth?: number
  /** Called when container space cannot fit both the primary pane and this sidebar. */
  onAutoCollapse?: () => void
  resizable?: boolean
  as?: 'aside' | 'div'
}) {
  const id = useId()
  const element = useRef<HTMLElement>(null)
  const drag = useRef<{ pointer: number; x: number; width: number } | null>(null)
  const [width, setWidth, currentWidth] = useApplicationState(
    () => savedWidth ?? readAppPreferences()[preference],
  )
  const [rememberedNarrowWidth, setRememberedNarrowWidth] = useState<number | null>(null)
  const [containerWidth, setContainerWidth] = useState<number | null>(null)
  const [dragging, setDragging] = useState(false)
  const collapsedForNarrowRef = useRef(false)
  const onAutoCollapseRef = useRef(onAutoCollapse)
  onAutoCollapseRef.current = onAutoCollapse
  useLayoutEffect(() => {
    const parent = element.current?.parentElement
    if (!parent) return
    const measure = () => setContainerWidth(parent.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(parent)
    return () => observer.disconnect()
  }, [])
  const layout = computeSidebarLayout({
    preferredWidth: width,
    rememberedNarrowWidth,
    containerWidth,
    maxFraction,
    maxWidth,
    reservedWidth,
    minPrimaryWidth,
  })
  const { minimum, maximum, visibleWidth } = layout
  useEffect(() => {
    if (layout.rememberedNarrowWidth !== rememberedNarrowWidth) {
      setRememberedNarrowWidth(layout.rememberedNarrowWidth)
    }
  }, [layout.rememberedNarrowWidth, rememberedNarrowWidth])
  useEffect(() => {
    if (!resizable) {
      collapsedForNarrowRef.current = false
      return
    }
    if (layout.shouldCollapse) {
      if (!collapsedForNarrowRef.current) {
        collapsedForNarrowRef.current = true
        onAutoCollapseRef.current?.()
      }
    } else {
      collapsedForNarrowRef.current = false
    }
  }, [layout.shouldCollapse, resizable])
  const clamp = (value: number) => Math.max(minimum, Math.min(maximum, value))
  const save = (committed = currentWidth.current) => {
    updateAppPreferences({ [preference]: committed })
    onWidthCommit?.(committed)
  }
  const applyExplicitWidth = (nextWidth: number, commit = false) => {
    const clamped = Math.max(DEFAULT_MIN_PANE_WIDTH, clamp(nextWidth))
    setRememberedNarrowWidth(null)
    setWidth(clamped)
    if (commit) save(clamped)
  }
  return (
    <Element
      {...props}
      id={id}
      ref={(node) => {
        element.current = node
      }}
      className={cn(
        'studio-side-panel studio-resizable-sidebar relative min-w-0',
        resizable && 'shrink-0',
        className,
      )}
      style={{
        ...props.style,
        ...(resizable
          ? {
              width: visibleWidth,
              maxWidth:
                minPrimaryWidth !== undefined
                  ? `min(${maxWidth}px, calc(${maxFraction * 100}% - ${reservedWidth}px), max(${minimum}px, calc(100% - ${minPrimaryWidth + reservedWidth}px)))`
                  : `min(${maxWidth}px, calc(${maxFraction * 100}% - ${reservedWidth}px))`,
            }
          : {}),
      }}
    >
      {children}
      {resizable && (
        <div
          role="separator"
          data-sidebar-resize-edge={side === 'left' ? 'right' : 'left'}
          aria-label={`Resize ${label}`}
          aria-controls={id}
          aria-orientation="vertical"
          aria-valuemin={minimum}
          aria-valuemax={maximum}
          aria-valuenow={visibleWidth}
          tabIndex={0}
          title="Drag or use arrow keys to resize; double-click to reset"
          className="absolute inset-y-0 z-40 mx-[-3px] w-3.5 cursor-col-resize touch-none select-none outline-none [-webkit-app-region:no-drag] before:absolute before:left-1/2 before:top-1/2 before:h-6 before:w-0.5 before:-translate-x-1/2 before:rounded-full before:bg-border after:absolute after:inset-y-0 after:left-1/2 after:w-px hover:after:bg-primary/60 focus-visible:after:bg-primary"
          onPointerDown={(event) => {
            if (event.button !== 0) return
            event.preventDefault()
            event.currentTarget.focus()
            event.currentTarget.setPointerCapture(event.pointerId)
            drag.current = {
              pointer: event.pointerId,
              x: event.clientX,
              width: element.current?.getBoundingClientRect().width ?? visibleWidth,
            }
            setDragging(true)
          }}
          onPointerMove={(event) => {
            if (drag.current?.pointer !== event.pointerId) return
            const delta = (event.clientX - drag.current.x) * (side === 'left' ? 1 : -1)
            applyExplicitWidth(drag.current.width + delta)
          }}
          onLostPointerCapture={() => {
            if (!drag.current) return
            drag.current = null
            setDragging(false)
            save()
          }}
          onPointerUp={(event) => {
            if (event.currentTarget.hasPointerCapture(event.pointerId))
              event.currentTarget.releasePointerCapture(event.pointerId)
          }}
          onPointerCancel={(event) => {
            if (event.currentTarget.hasPointerCapture(event.pointerId))
              event.currentTarget.releasePointerCapture(event.pointerId)
          }}
          onDoubleClick={() => {
            if (rememberedNarrowWidth !== null) {
              setRememberedNarrowWidth(null)
              return
            }
            const reset = defaultAppPreferences[preference]
            setRememberedNarrowWidth(null)
            setWidth(reset)
            save(reset)
          }}
          onKeyDown={(event) => {
            const step = event.shiftKey ? 50 : 10
            const next =
              event.key === 'Home'
                ? minimum
                : event.key === 'End'
                  ? maximum
                  : event.key === 'ArrowLeft'
                    ? visibleWidth + (side === 'left' ? -step : step)
                    : event.key === 'ArrowRight'
                      ? visibleWidth + (side === 'left' ? step : -step)
                      : null
            if (next === null) return
            event.preventDefault()
            applyExplicitWidth(next, true)
          }}
        />
      )}
      {dragging && <div className="fixed inset-0 z-30 cursor-col-resize select-none" aria-hidden />}
    </Element>
  )
}
