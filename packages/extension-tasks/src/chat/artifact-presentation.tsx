import { AppWindow, CodeXml, FileText, Shapes, Sparkles } from 'lucide-react'
import type { ArtifactReference } from '@dovo/protocol'
import { cn } from '@dovo/studio-ui'

const presentation = {
  markdown: {
    icon: FileText,
    tone: 'text-status-warning',
    canvas: 'bg-status-warning/[0.04]',
    badge: 'border-status-warning/20 bg-status-warning/10 text-status-warning',
    tile: 'border-status-warning/20 bg-status-warning/10 text-status-warning',
  },
  mdx: {
    icon: Sparkles,
    tone: 'text-ink-accent',
    canvas: 'bg-ink-accent/[0.05]',
    badge: 'border-ink-accent/25 bg-ink-accent/10 text-ink-accent',
    tile: 'border-ink-accent/25 bg-ink-accent/10 text-ink-accent',
  },
  html: {
    icon: AppWindow,
    tone: 'text-status-info',
    canvas: 'bg-status-info/[0.04]',
    badge: 'border-status-info/20 bg-status-info/10 text-status-info',
    tile: 'border-status-info/20 bg-status-info/10 text-status-info',
  },
  svg: {
    icon: Shapes,
    tone: 'text-status-done',
    canvas: 'bg-status-done/[0.04]',
    badge: 'border-status-done/20 bg-status-done/10 text-status-done',
    tile: 'border-status-done/20 bg-status-done/10 text-status-done',
  },
  code: {
    icon: CodeXml,
    tone: 'text-status-success',
    canvas: 'bg-status-success/[0.04]',
    badge: 'border-status-success/20 bg-status-success/10 text-status-success',
    tile: 'border-status-success/20 bg-status-success/10 text-status-success',
  },
}

const formatPresentation = (format: ArtifactReference['format']) =>
  presentation[format] ?? presentation.markdown

export function artifactFormatTileClass(format: ArtifactReference['format']) {
  return formatPresentation(format).tile
}

export function ArtifactIcon({
  format,
  className,
}: {
  format: ArtifactReference['format']
  className?: string
}) {
  const { icon: Icon, tone } = formatPresentation(format)
  return <Icon aria-hidden="true" strokeWidth={1.6} className={cn('size-4', tone, className)} />
}

export function ArtifactFormatBadge({
  format,
  label,
  className,
}: {
  format: ArtifactReference['format']
  label: string
  className?: string
}) {
  const { icon: Icon, tone } = formatPresentation(format)
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-[var(--radius-control)] border border-border-hairline bg-surface-l2 px-1.5 py-0.5 text-micro font-medium leading-none text-ink-secondary',
        className,
      )}
    >
      <Icon aria-hidden="true" strokeWidth={1.75} className={cn('size-3 shrink-0', tone)} />
      <span className="truncate">{label}</span>
    </span>
  )
}

/** Format illustrations keep library browsing fast without fetching or running artifact bodies. */
export function ArtifactThumbnail({ format }: { format: ArtifactReference['format'] }) {
  const { tone } = formatPresentation(format)
  return (
    <div
      aria-hidden="true"
      className={cn(
        'relative flex h-full w-full items-center justify-center overflow-hidden bg-surface-inset',
        tone,
      )}
    >
      {format === 'markdown' ? (
        <div className="relative mt-8 w-36 rounded-t-[var(--radius-control)] border border-b-0 border-border-hairline bg-surface-l2 p-3.5">
          <div className="mb-2.5 flex items-center gap-2">
            <span className="flex size-5 items-center justify-center rounded-[var(--radius-sm)] bg-current/10">
              <FileText className="size-3" strokeWidth={1.75} />
            </span>
            <div className="h-1.5 w-14 rounded-full bg-current/30" />
          </div>
          <div className="space-y-1.5">
            <div className="h-1.5 w-full rounded-full bg-ink-primary/15" />
            <div className="h-1.5 w-5/6 rounded-full bg-ink-primary/10" />
            <div className="h-1.5 w-full rounded-full bg-ink-primary/10" />
            <div className="h-1.5 w-2/3 rounded-full bg-ink-primary/10" />
          </div>
        </div>
      ) : format === 'html' || format === 'mdx' ? (
        <div className="relative w-44 overflow-hidden rounded-[var(--radius-control)] border border-border-hairline bg-surface-l2">
          <div className="flex items-center gap-1.5 border-b border-border-hairline bg-surface-inset px-2.5 py-1.5">
            {[0, 1, 2].map((index) => (
              <span key={index} className="size-1.5 rounded-full bg-current/30" />
            ))}
            <span className="ml-2 h-1.5 w-14 rounded-full bg-ink-primary/10" />
          </div>
          <div className="flex items-center gap-2.5 p-3">
            <div className="flex size-8 shrink-0 items-center justify-center rounded-[var(--radius-sm)] bg-current/10">
              {format === 'mdx' ? (
                <Sparkles className="size-4" strokeWidth={1.6} />
              ) : (
                <AppWindow className="size-4" strokeWidth={1.6} />
              )}
            </div>
            <div className="flex-1 space-y-1.5">
              <div className="h-1.5 w-4/5 rounded-full bg-current/30" />
              <div className="h-1.5 w-full rounded-full bg-ink-primary/10" />
              <div className="h-1.5 w-3/5 rounded-full bg-ink-primary/10" />
            </div>
          </div>
        </div>
      ) : format === 'svg' ? (
        <div className="relative flex size-20 items-center justify-center rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2">
          <Shapes className="size-9" strokeWidth={1.25} />
        </div>
      ) : (
        <div className="relative w-44 overflow-hidden rounded-[var(--radius-control)] border border-border-hairline bg-surface-l2 p-3">
          <div className="mb-2.5 flex items-center gap-2">
            <CodeXml className="size-3.5 shrink-0" strokeWidth={1.75} />
            <div className="h-1.5 w-14 rounded-full bg-current/30" />
          </div>
          <div className="space-y-1.5">
            <div className="h-1.5 w-16 rounded-full bg-current/25" />
            <div className="ml-3 h-1.5 w-24 rounded-full bg-ink-primary/15" />
            <div className="ml-3 h-1.5 w-14 rounded-full bg-ink-primary/10" />
            <div className="h-1.5 w-10 rounded-full bg-current/20" />
          </div>
        </div>
      )}
    </div>
  )
}
