import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useEffect, useRef, useState, type ComponentProps } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowUpRight,
  Check,
  Code2,
  Copy,
  Download,
  Globe,
  ImageIcon,
  Maximize2,
  Package,
  X,
} from 'lucide-react'
import type {
  InlineSourceCitation,
  RichCardItem,
  RichCardList,
  SafeSvgDiagram,
} from '@dovo/protocol'
import { copyTextToClipboard } from '../../clipboard'
import { Tooltip, TooltipContent, TooltipTrigger } from '../ui/tooltip'
import { cn } from '../../lib/utils'

export function SvgDiagramView({
  diagram,
  source,
  className,
}: {
  diagram: SafeSvgDiagram
  source: string
  className?: string
}) {
  const uiText = useInterfaceText()

  const [showSource, setShowSource] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const [copied, setCopied] = useState(false)
  const fullscreenDialogRef = useRef<HTMLDivElement>(null)
  const closeFullscreenRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!fullscreen) return
    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    closeFullscreenRef.current?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault()
        setFullscreen(false)
        return
      }
      if (event.key !== 'Tab' || !fullscreenDialogRef.current) return
      const focusable = Array.from(
        fullscreenDialogRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      )
      if (!focusable.length) return
      const first = focusable[0]!
      const last = focusable[focusable.length - 1]!
      if (event.shiftKey) {
        if (
          document.activeElement === first ||
          !fullscreenDialogRef.current.contains(document.activeElement)
        ) {
          event.preventDefault()
          last.focus()
        }
      } else if (
        document.activeElement === last ||
        !fullscreenDialogRef.current.contains(document.activeElement)
      ) {
        event.preventDefault()
        first.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      if (previousFocus?.isConnected) previousFocus.focus()
    }
  }, [fullscreen])

  const handleCopy = () => {
    void copyTextToClipboard(source).then(() => {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    })
  }

  const handleDownload = () => {
    const blob = new Blob([diagram.svg], { type: 'image/svg+xml;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'diagram.svg'
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  // Render SVG via an inert data URI <img> instead of innerHTML so browsers never execute
  // embedded scripts, event handlers, or active SMIL/foreignObject payloads in host DOM.
  const svgDataUri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(diagram.svg)}`

  return (
    <figure
      data-svg-diagram
      aria-label={diagram.caption ?? uiText('SVG diagram')}
      className={cn(
        'group/svg not-prose relative my-3.5 overflow-hidden rounded-2xl border border-border-hairline bg-surface-l1/85 p-4 sm:p-5',
        className,
      )}
    >
      <div className="absolute right-2.5 top-2.5 z-10 flex items-center gap-1 opacity-0 motion-safe:transition-opacity group-hover/svg:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100">
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label={showSource ? uiText('Show SVG diagram') : uiText('Show SVG source')}
              onClick={() => setShowSource((prev) => !prev)}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-border-hairline bg-surface-l3/90 px-2 text-micro font-medium text-ink-secondary backdrop-blur-xs hover:bg-control-hover hover:text-ink-primary"
            >
              {showSource ? (
                <>
                  <ImageIcon className="size-3" aria-hidden="true" />
                  <span>{uiText('Diagram')}</span>
                </>
              ) : (
                <>
                  <Code2 className="size-3" aria-hidden="true" />
                  <span>{uiText('Source')}</span>
                </>
              )}
            </button>
          </TooltipTrigger>
          <TooltipContent>
            {showSource ? uiText('Show diagram') : uiText('View source')}
          </TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label="Download SVG"
              onClick={handleDownload}
              className="inline-flex size-7 items-center justify-center rounded-md border border-border-hairline bg-surface-l3/90 text-ink-secondary backdrop-blur-xs hover:bg-control-hover hover:text-ink-primary"
            >
              <Download className="size-3" aria-hidden="true" />
            </button>
          </TooltipTrigger>
          <TooltipContent>Download SVG</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label="Copy SVG source"
              onClick={handleCopy}
              className="inline-flex size-7 items-center justify-center rounded-md border border-border-hairline bg-surface-l3/90 text-ink-secondary backdrop-blur-xs hover:bg-control-hover hover:text-ink-primary"
            >
              {copied ? (
                <Check className="size-3 text-status-success" aria-hidden="true" />
              ) : (
                <Copy className="size-3" aria-hidden="true" />
              )}
            </button>
          </TooltipTrigger>
          <TooltipContent>Copy SVG</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label="Expand SVG diagram"
              onClick={() => setFullscreen(true)}
              className="inline-flex size-7 items-center justify-center rounded-md border border-border-hairline bg-surface-l3/90 text-ink-secondary backdrop-blur-xs hover:bg-control-hover hover:text-ink-primary"
            >
              <Maximize2 className="size-3" aria-hidden="true" />
            </button>
          </TooltipTrigger>
          <TooltipContent>Fullscreen</TooltipContent>
        </Tooltip>
      </div>

      {showSource ? (
        <pre className="m-0 overflow-x-auto rounded-xl border border-border-hairline bg-surface-l2/80 p-3.5 font-mono text-xs leading-relaxed text-ink-secondary">
          <code>{source}</code>
        </pre>
      ) : (
        <>
          <div className="flex w-full items-center justify-center overflow-x-auto">
            <img
              src={svgDataUri}
              alt={diagram.caption ?? uiText('SVG diagram')}
              className="mx-auto block h-auto max-w-full"
            />
          </div>
          {diagram.caption && (
            <figcaption className="mt-3 text-xs leading-relaxed text-ink-secondary">
              {diagram.caption}
            </figcaption>
          )}
        </>
      )}

      {fullscreen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={fullscreenDialogRef}
            role="dialog"
            aria-modal="true"
            aria-label={diagram.caption ?? 'SVG diagram fullscreen'}
            className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-background/95 p-6 backdrop-blur-sm"
            onClick={() => setFullscreen(false)}
          >
            <div
              className="absolute right-4 top-4 flex items-center gap-1.5"
              onClick={(event) => event.stopPropagation()}
            >
              <button
                type="button"
                aria-label="Download SVG"
                onClick={handleDownload}
                className="inline-flex size-8 items-center justify-center rounded-md border border-border-hairline bg-surface-l3 text-ink-secondary hover:bg-control-hover hover:text-ink-primary"
              >
                <Download className="size-4" aria-hidden="true" />
              </button>
              <button
                ref={closeFullscreenRef}
                type="button"
                aria-label="Close fullscreen"
                onClick={() => setFullscreen(false)}
                className="inline-flex size-8 items-center justify-center rounded-md border border-border-hairline bg-surface-l3 text-ink-secondary hover:bg-control-hover hover:text-ink-primary"
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            </div>
            <div
              className="flex max-h-[85dvh] w-full max-w-5xl flex-col items-center justify-center overflow-auto overscroll-contain rounded-2xl border border-border-hairline bg-surface-l1 p-6"
              onClick={(event) => event.stopPropagation()}
            >
              <img
                src={svgDataUri}
                alt={diagram.caption ?? uiText('SVG diagram')}
                className="mx-auto block h-auto max-h-[75dvh] max-w-full"
              />
              {diagram.caption && (
                <p className="mt-4 text-center text-xs text-ink-secondary">{diagram.caption}</p>
              )}
            </div>
          </div>,
          document.body,
        )}
    </figure>
  )
}

function RichCardRow({ item }: { item: RichCardItem }) {
  const [imageError, setImageError] = useState(false)
  const hasImage = Boolean(item.image && !imageError)

  return (
    <article className="flex items-start gap-4 py-4 first:pt-2 last:pb-2 sm:gap-5">
      <div
        className={cn(
          'flex size-24 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-border-hairline sm:size-28',
          hasImage ? 'bg-white p-2' : 'bg-surface-l2/80 text-ink-tertiary',
        )}
      >
        {hasImage ? (
          <img
            src={item.image}
            alt={item.title}
            loading="lazy"
            className="max-h-full max-w-full object-contain"
            onError={() => setImageError(true)}
          />
        ) : (
          <Package className="size-7 opacity-60" aria-hidden="true" />
        )}
      </div>

      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
          {item.url ? (
            <a
              href={item.url}
              target="_blank"
              rel="noopener noreferrer"
              className="break-words text-sm font-semibold leading-snug text-ink-primary underline decoration-ink-tertiary decoration-dotted underline-offset-[5px] hover:decoration-ink-primary hover:decoration-solid"
            >
              {item.title}
            </a>
          ) : (
            <h4 className="m-0 break-words text-sm font-semibold leading-snug text-ink-primary">
              {item.title}
            </h4>
          )}
          {item.badge && (
            <span className="inline-flex items-center rounded-full border border-ink-accent/30 bg-surface-selection/70 px-2 py-px text-micro font-medium text-ink-accent">
              {item.badge}
            </span>
          )}
        </div>

        {(item.price || item.rating) && (
          <div className="flex flex-wrap items-center gap-2">
            {item.price && (
              <span className="text-sm font-semibold tabular-nums text-ink-primary">
                {item.price}
              </span>
            )}
            {item.rating && (
              <span className="text-xs font-medium text-ink-secondary">{item.rating}</span>
            )}
          </div>
        )}

        {item.source && <p className="m-0 text-xs text-ink-secondary">{item.source}</p>}

        {item.description && (
          <p className="m-0 pt-0.5 text-sm leading-relaxed text-ink-primary/90">
            {item.description}
          </p>
        )}

        {item.specs && item.specs.length > 0 && (
          <ul className="m-0 list-disc space-y-0.5 pl-4 pt-0.5 text-sm leading-relaxed text-ink-primary/90 marker:text-ink-tertiary">
            {item.specs.map((spec, index) => (
              <li key={index}>{spec}</li>
            ))}
          </ul>
        )}

        {item.ctaLabel && (
          <div className="pt-1">
            {item.ctaUrl ? (
              <a
                href={item.ctaUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-sm font-medium text-ink-primary underline decoration-ink-tertiary decoration-dotted underline-offset-[5px] hover:decoration-ink-primary hover:decoration-solid"
              >
                <span>{item.ctaLabel}</span>
                <ArrowUpRight className="size-3.5 text-ink-secondary" aria-hidden="true" />
              </a>
            ) : (
              <span className="text-sm font-medium text-ink-secondary">{item.ctaLabel}</span>
            )}
          </div>
        )}
      </div>
    </article>
  )
}

export function RichCardListView({ list, className }: { list: RichCardList; className?: string }) {
  return (
    <section
      data-rich-cards
      aria-label={list.title ?? 'Recommendations'}
      className={cn('not-prose my-3.5', className)}
    >
      {list.title && <h3 className="mb-2 text-xs font-medium text-ink-tertiary">{list.title}</h3>}
      <div className="divide-y divide-border-hairline">
        {list.items.map((item, index) => (
          <RichCardRow key={`${item.title}-${index}`} item={item} />
        ))}
      </div>
    </section>
  )
}

export function InlineSourceCitationPill({
  citation,
  ...props
}: ComponentProps<'a'> & { citation: InlineSourceCitation }) {
  const label = citation.host ? `${citation.label} (${citation.host})` : citation.label
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <a
          {...props}
          data-source-citation
          aria-label={props['aria-label'] ?? label}
          className="mx-0.5 inline-flex max-w-52 items-center gap-1.5 rounded-full border border-border-hairline bg-surface-l2/90 px-2 py-0.5 align-baseline text-micro font-medium leading-tight text-ink-secondary no-underline motion-safe:transition-colors hover:border-border-default hover:bg-control-hover hover:text-ink-primary"
        >
          <span className="flex size-3.5 shrink-0 items-center justify-center rounded-full bg-ink-accent/15 text-ink-accent">
            <Globe className="size-2.5" aria-hidden="true" />
          </span>
          <span className="truncate">{citation.label}</span>
          {citation.extraCount ? (
            <span className="shrink-0 tabular-nums text-ink-tertiary">+{citation.extraCount}</span>
          ) : null}
        </a>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}
