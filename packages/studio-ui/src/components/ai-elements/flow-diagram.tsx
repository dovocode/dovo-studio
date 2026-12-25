import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Fragment, useState } from 'react'
import { ArrowDown, Check, Code2, Copy, Workflow } from 'lucide-react'
import type { FlowCard, FlowDiagram, FlowNodeTone } from '@dovo/protocol'
import { copyTextToClipboard } from '../../clipboard'
import { cn } from '../../lib/utils'

const TITLE_TONE: Record<FlowNodeTone, string> = {
  default: 'text-ink-primary',
  green: 'text-status-success',
  red: 'text-status-error',
  amber: 'text-status-warning',
  blue: 'text-ink-accent',
  purple: 'text-status-done',
  muted: 'text-ink-secondary',
}

function branchGridClass(count: number): string {
  if (count <= 1) return 'grid-cols-1'
  if (count === 2) return 'grid-cols-1 sm:grid-cols-2'
  if (count === 3) return 'grid-cols-1 sm:grid-cols-3'
  return 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4'
}

function FlowStepCard({ card }: { card: FlowCard }) {
  const accented = card.tone !== 'default'
  return (
    <div
      className={cn(
        'flex min-w-0 flex-col items-center justify-center rounded-xl border border-border-hairline bg-surface-l2/85 px-4 py-3.5 text-center sm:px-5 sm:py-4',
      )}
    >
      {card.badge && (
        <span className="mb-1.5 inline-flex items-center rounded-full border border-border-hairline bg-surface-l3 px-2 py-px text-micro font-medium uppercase tracking-wider text-ink-tertiary">
          {card.badge}
        </span>
      )}
      <div
        className={cn(
          'max-w-full break-words text-sm font-semibold leading-snug tracking-[-0.01em]',
          TITLE_TONE[card.tone],
        )}
      >
        {card.title}
      </div>
      {card.subtitle && (
        <div
          className={cn(
            'mt-1 max-w-full break-words text-control leading-relaxed',
            accented ? 'text-ink-primary/90' : 'text-ink-secondary',
          )}
        >
          {card.subtitle}
        </div>
      )}
    </div>
  )
}

export function FlowDiagramView({
  diagram,
  source,
  className,
}: {
  diagram: FlowDiagram
  source: string
  className?: string
}) {
  const uiText = useInterfaceText()

  const [showSource, setShowSource] = useState(false)
  const [copied, setCopied] = useState(false)

  const handleCopy = () => {
    void copyTextToClipboard(source).then(() => {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    })
  }

  return (
    <figure
      data-flow-diagram
      aria-label={diagram.title ?? uiText('Flow diagram')}
      className={cn(
        'group/flow not-prose relative my-3.5 overflow-hidden rounded-2xl border border-border-hairline bg-surface-l1/75 p-3.5 sm:p-4',
        className,
      )}
    >
      <div className="absolute right-2.5 top-2.5 z-10 flex items-center gap-1 opacity-0 motion-safe:transition-opacity group-hover/flow:opacity-100 focus-within:opacity-100">
        <button
          type="button"
          aria-label={showSource ? uiText('Show diagram') : uiText('Show diagram source')}
          title={showSource ? uiText('Show diagram') : uiText('View source')}
          onClick={() => setShowSource((prev) => !prev)}
          className="inline-flex h-7 items-center gap-1 rounded-md border border-border-hairline bg-surface-l3/90 px-2 text-micro font-medium text-ink-secondary backdrop-blur-xs hover:bg-control-hover hover:text-ink-primary"
        >
          {showSource ? (
            <>
              <Workflow className="size-3" aria-hidden="true" />
              <span>{uiText('Diagram')}</span>
            </>
          ) : (
            <>
              <Code2 className="size-3" aria-hidden="true" />
              <span>{uiText('Source')}</span>
            </>
          )}
        </button>
        <button
          type="button"
          aria-label="Copy diagram source"
          title="Copy source"
          onClick={handleCopy}
          className="inline-flex size-7 items-center justify-center rounded-md border border-border-hairline bg-surface-l3/90 text-ink-secondary backdrop-blur-xs hover:bg-control-hover hover:text-ink-primary"
        >
          {copied ? (
            <Check className="size-3 text-status-success" aria-hidden="true" />
          ) : (
            <Copy className="size-3" aria-hidden="true" />
          )}
        </button>
      </div>

      {diagram.title && (
        <figcaption className="mb-3 text-center text-xs font-medium uppercase tracking-wider text-ink-tertiary">
          {diagram.title}
        </figcaption>
      )}

      {showSource ? (
        <pre className="m-0 overflow-x-auto rounded-xl border border-border-hairline bg-surface-l2/80 p-3.5 font-mono text-xs leading-relaxed text-ink-secondary">
          <code>{source}</code>
        </pre>
      ) : (
        <div className="flex flex-col">
          {diagram.steps.map((step, index) => (
            <Fragment key={index}>
              {index > 0 && (
                <div
                  aria-hidden="true"
                  className="my-2 flex items-center justify-center gap-1.5 text-ink-tertiary"
                >
                  <ArrowDown className="size-4 stroke-[1.75]" />
                  {step.connectorLabel && (
                    <span className="rounded-full border border-border-hairline bg-surface-l2 px-2 py-px text-micro text-ink-secondary">
                      {step.connectorLabel}
                    </span>
                  )}
                </div>
              )}
              {step.cards.length === 1 ? (
                <FlowStepCard card={step.cards[0]!} />
              ) : (
                <div className={cn('grid gap-2.5 sm:gap-3', branchGridClass(step.cards.length))}>
                  {step.cards.map((card, cardIndex) => (
                    <FlowStepCard key={cardIndex} card={card} />
                  ))}
                </div>
              )}
            </Fragment>
          ))}
        </div>
      )}
    </figure>
  )
}
