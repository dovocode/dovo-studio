/**
 * Layout-preserving loading skeletons for lazy-loaded thread panes, inline bars, and modal dialogs.
 * Replaces bare `<Suspense fallback={null}>` boundaries so panels never collapse or flash empty
 * while chunks load.
 */
export function PaneSkeleton({ label = 'Loading panel' }: { label?: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={label}
      className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 p-4"
    >
      <div className="flex items-center justify-between gap-2 border-b border-border-hairline pb-3">
        <div className="h-4 w-36 animate-pulse rounded bg-muted/60 motion-reduce:animate-none" />
        <div className="h-4 w-16 animate-pulse rounded bg-muted/50 motion-reduce:animate-none" />
      </div>
      <div className="space-y-2.5">
        <div className="h-3.5 w-3/4 animate-pulse rounded bg-muted/50 motion-reduce:animate-none" />
        <div className="h-3.5 w-full animate-pulse rounded bg-muted/40 motion-reduce:animate-none" />
        <div className="h-3.5 w-5/6 animate-pulse rounded bg-muted/40 motion-reduce:animate-none" />
      </div>
      <div className="mt-2 h-24 w-full animate-pulse rounded-md border border-border-hairline bg-muted/30 motion-reduce:animate-none" />
    </div>
  )
}

export function InlineBarSkeleton({ label = 'Loading controls' }: { label?: string }) {
  return (
    <span
      role="status"
      aria-live="polite"
      aria-label={label}
      className="inline-flex h-6 w-24 shrink-0 animate-pulse items-center rounded bg-muted/50 motion-reduce:animate-none"
    />
  )
}

export function DialogLoadingFallback({ label = 'Loading dialog' }: { label?: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={label}
      className="pointer-events-none fixed bottom-4 right-4 z-50 flex items-center gap-2 rounded-md border border-border bg-popover px-3 py-1.5 text-xs text-muted-foreground shadow-md"
    >
      <span className="size-2 animate-pulse rounded-full bg-primary motion-reduce:animate-none" />
      <span>{label}</span>
    </div>
  )
}
