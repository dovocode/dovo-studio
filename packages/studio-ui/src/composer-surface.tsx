import { useAppPreferences } from '@dovo/studio-core'
import { useLayoutEffect, useRef, type ComponentProps, type ReactNode } from 'react'
import { ArrowUp, LoaderCircle } from 'lucide-react'
import {
  PromptInput,
  PromptInputFooter,
  PromptInputTools,
  PromptInputTextarea,
  PromptInputSubmit,
} from './components/ai-elements/prompt-input'
import { MessageResponse } from './components/ai-elements/message'
import { cn } from './lib/utils'

/** Shared presentation; callers own drafts, task lifecycle and submission. */
export function ComposerSurface({
  children,
  controls,
  leadingActions,
  actions,
  error,
  collapsed = false,
  compact = false,
  className,
  ...props
}: ComponentProps<typeof PromptInput> & {
  controls: ReactNode
  leadingActions?: ReactNode
  actions: ReactNode
  error?: string
  collapsed?: boolean
  compact?: boolean
}) {
  const surface = useRef<HTMLFormElement>(null)
  const animateLayout = useRef<(() => void) | undefined>(undefined)
  const motion = useAppPreferences().motion
  const motionRef = useRef(motion)
  motionRef.current = motion
  useLayoutEffect(() => {
    const form = surface.current
    if (!form?.closest('.task-composer') || collapsed) return
    const elements = () => [
      form,
      ...form.querySelectorAll<HTMLElement>(
        ':scope > textarea, :scope > [data-composer-input], [data-composer-leading], [data-composer-controls], [data-composer-actions], [data-composer-footer] button',
      ),
    ]
    const measure = () =>
      elements().map((element) => ({
        element,
        bounds: element.getBoundingClientRect(),
        // Inputs animate their padding and height: a textarea, or a rich editor's host.
        padding:
          element.tagName === 'TEXTAREA' || element.hasAttribute('data-composer-input')
            ? getComputedStyle(element).padding
            : undefined,
        parent: element.matches('button')
          ? element.closest<HTMLElement>(
              '[data-composer-leading], [data-composer-controls], [data-composer-actions]',
            )
          : form,
      }))
    const isIdle = () => form.hasAttribute('data-idle')
    let idle = isIdle()
    let previous = measure()
    let animations: Animation[] = []
    // Animate the layout change without scaling text or icons. Natural content sizing still
    // owns the expanded height, and an interrupted transition starts from its current frame.
    const updateLayout = () => {
      const nextIdle = isIdle()
      if (idle !== nextIdle) {
        idle = nextIdle
        // Read the current visual frame before cancelling an in-flight transition.
        // ResizeObserver may still hold the previous frame when focus changes again.
        if (animations.some((animation) => animation.playState === 'running')) previous = measure()
        animations.forEach((animation) => animation.cancel())
        const next = measure()
        const reduceMotion =
          motionRef.current === 'reduce' ||
          document.documentElement.dataset.motion === 'reduce' ||
          (globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false)
        if (!reduceMotion) {
          const timing = { duration: 280, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
          const previousSurface = previous[0].bounds
          const nextSurface = next[0].bounds
          form.setAttribute('data-layout-animating', '')
          animations = next.map(({ element, bounds, padding, parent }, index) => {
            if (index === 0)
              return element.animate(
                [{ height: `${previousSurface.height}px` }, { height: `${nextSurface.height}px` }],
                timing,
              )
            const previousElement = previous.find((entry) => entry.element === element)
            const before = previousElement?.bounds
            if (!before?.width || !bounds.width)
              return element.animate(
                [
                  { opacity: 0, transform: 'translateY(6px)' },
                  { opacity: 1, transform: 'translateY(0)' },
                ],
                timing,
              )
            // Children move relative to their animated toolbar group, so model/effort and
            // wrapped actions do not jump inside a group that is itself moving.
            const previousParent =
              previous.find((entry) => entry.element === parent)?.bounds ?? previousSurface
            const nextParent = next.find((entry) => entry.element === parent)?.bounds ?? nextSurface
            const x = before.x - previousParent.x - (bounds.x - nextParent.x)
            const y = before.y - previousParent.y - (bounds.y - nextParent.y)
            return element.animate(
              [
                {
                  transform: `translate(${x}px, ${y}px)`,
                  padding: previousElement?.padding,
                  height: padding ? `${before.height}px` : undefined,
                  minHeight: padding ? `${before.height}px` : undefined,
                  maxHeight: padding ? `${Math.max(before.height, bounds.height)}px` : undefined,
                },
                {
                  transform: 'translate(0, 0)',
                  padding,
                  height: padding ? `${bounds.height}px` : undefined,
                  minHeight: padding ? `${bounds.height}px` : undefined,
                  maxHeight: padding ? `${Math.max(before.height, bounds.height)}px` : undefined,
                },
              ],
              timing,
            )
          })
          const surfaceAnimation = animations[0]
          surfaceAnimation.onfinish = () => {
            if (animations[0] !== surfaceAnimation) return
            form.removeAttribute('data-layout-animating')
            previous = measure()
          }
        } else {
          form.removeAttribute('data-layout-animating')
        }
      }
      previous = measure()
    }
    animateLayout.current = updateLayout
    let frame: number | undefined
    const scheduleMeasurement = () => {
      frame ??= requestAnimationFrame(() => {
        frame = undefined
        updateLayout()
      })
    }
    // A model label or toolbar can resize without changing the form's dimensions. Keep the
    // animation baseline current for those changes, without reading layout on unrelated renders.
    const observer = new ResizeObserver(scheduleMeasurement)
    const observed = new Set<HTMLElement>()
    const observeElements = () => {
      const current = new Set(elements())
      for (const element of observed) {
        if (current.has(element)) continue
        observer.unobserve(element)
        observed.delete(element)
      }
      for (const element of current) {
        if (observed.has(element)) continue
        observed.add(element)
        observer.observe(element)
      }
    }
    observeElements()
    const mutations = new MutationObserver((records) => {
      const structureChanged = records.some(
        (record) =>
          record.type === 'childList' &&
          [...record.addedNodes, ...record.removedNodes].some((node) => node instanceof Element),
      )
      if (structureChanged) observeElements()
      // React can rewrite an unchanged textarea defaultValue on every render. Text-only
      // mutations need no measurement: ResizeObserver catches any resulting size change.
      if (structureChanged || records.some((record) => record.type === 'attributes'))
        scheduleMeasurement()
    })
    mutations.observe(form, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'style', 'hidden'],
    })
    return () => {
      mutations.disconnect()
      observer.disconnect()
      if (frame !== undefined) cancelAnimationFrame(frame)
      form.removeAttribute('data-layout-animating')
      animations.forEach((animation) => animation.cancel())
      animateLayout.current = undefined
    }
  }, [collapsed])
  useLayoutEffect(() => animateLayout.current?.(), [compact, collapsed])
  return (
    <PromptInput
      ref={surface}
      data-idle={compact || undefined}
      className={cn(
        'studio-composer relative z-10 mx-auto max-w-[var(--chat-max)]',
        collapsed && 'max-h-12 overflow-hidden',
        className,
      )}
      {...props}
    >
      {children}
      <PromptInputFooter data-composer-footer="">
        {leadingActions && (
          <div data-composer-leading="" className="flex shrink-0 items-center gap-1">
            {leadingActions}
          </div>
        )}
        <PromptInputTools data-composer-controls="">{controls}</PromptInputTools>
        <div data-composer-actions="" className="flex max-w-full shrink-0 items-center justify-end">
          {actions}
        </div>
      </PromptInputFooter>
      {error && (
        <p role="alert" className="px-3 pb-2 text-xs text-destructive">
          {error}
        </p>
      )}
    </PromptInput>
  )
}

export function ComposerTextarea({
  value,
  hidden,
  preview = true,
  className,
  ...props
}: ComponentProps<typeof PromptInputTextarea> & {
  value: string
  hidden?: boolean
  preview?: boolean
}) {
  const { markdownComposerPreview } = useAppPreferences()
  return (
    <>
      {!hidden && preview && markdownComposerPreview && value.trim() && (
        <div
          aria-label="Formatted message preview"
          className="max-h-[min(10rem,28dvh)] overflow-y-auto overscroll-contain border-b px-4 py-3 text-sm"
        >
          <MessageResponse>{value}</MessageResponse>
        </div>
      )}
      <PromptInputTextarea className={cn(hidden && 'hidden', className)} value={value} {...props} />
    </>
  )
}

export function ComposerSubmit({
  busy,
  children,
  className,
  ...props
}: ComponentProps<typeof PromptInputSubmit>) {
  return (
    <PromptInputSubmit
      data-composer-submit=""
      busy={busy}
      className={cn(
        'size-8 rounded-full bg-primary text-primary-foreground hover:bg-primary/90 disabled:border disabled:border-border-hairline disabled:bg-control-disabled disabled:text-ink-disabled disabled:opacity-100',
        className,
      )}
      {...props}
    >
      {children ??
        (busy ? <LoaderCircle className="size-4 animate-spin" /> : <ArrowUp className="size-4" />)}
    </PromptInputSubmit>
  )
}

export function ComposerWorkspaceBar({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      role="group"
      aria-label="Project and checkout"
      data-composer-workspace=""
      className={cn(
        'studio-composer-workspace flex flex-wrap items-center text-muted-foreground',
        className,
      )}
      {...props}
    />
  )
}
