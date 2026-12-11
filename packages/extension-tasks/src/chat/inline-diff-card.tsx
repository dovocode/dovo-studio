import {
  exportTableAsAlignedText,
  exportTableAsSvg,
  formatRetryCountdown,
  parseMarkdownTable,
  type RetryCountdownInput,
} from '@dovo/client-runtime'
import { Button } from '@dovo/studio-ui'

/** Inline `.diff` / `.patch` code viewer with green/red line highlights and optional "Add to chat" action. */
export function InlineDiffCard({
  fileName,
  diffText,
  onAddToChat,
}: {
  fileName: string
  diffText: string
  onAddToChat?: (snippet: string) => void
}) {
  const lines = diffText.split(/\r?\n/)
  return (
    <section
      aria-label={`Diff ${fileName}`}
      className="overflow-hidden rounded-lg border border-border text-xs"
    >
      <div className="flex items-center justify-between border-b border-border bg-muted/40 px-3 py-1.5">
        <span className="font-mono font-medium text-foreground">{fileName}</span>
        {onAddToChat && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() =>
              onAddToChat(`Regarding ${fileName}:\n\`\`\`diff\n${diffText.slice(0, 2000)}\n\`\`\``)
            }
          >
            Add to chat
          </Button>
        )}
      </div>
      <pre className="max-h-80 overflow-auto p-2 font-mono text-[11px] leading-relaxed">
        {lines.map((line, index) => {
          const lineClass =
            line.startsWith('+') && !line.startsWith('+++')
              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
              : line.startsWith('-') && !line.startsWith('---')
                ? 'bg-destructive/15 text-destructive'
                : line.startsWith('@@')
                  ? 'bg-sky-500/10 text-sky-600 dark:text-sky-300'
                  : 'text-foreground'
          return (
            <div key={index} className={`px-1 ${lineClass}`}>
              {line || ' '}
            </div>
          )
        })}
      </pre>
    </section>
  )
}

/** Live retry countdown status pill (`Retrying in 8s · attempt 2/10`). */
export function RetryCountdownBanner({
  countdown,
  onCancelRetry,
}: {
  countdown: RetryCountdownInput
  onCancelRetry?: () => void
}) {
  const view = formatRetryCountdown(countdown)
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex items-center justify-between gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-700 dark:text-amber-300"
    >
      <span>
        <strong>{view.label}</strong>
        {view.detail ? ` — ${view.detail}` : ''}
      </span>
      {onCancelRetry && (
        <Button type="button" size="sm" variant="ghost" onClick={onCancelRetry}>
          Stop retrying
        </Button>
      )}
    </div>
  )
}

/** Export actions for Markdown tables in chat (Copy aligned text or Export SVG image). */
export function TableExportButtons({
  markdownTable,
  onCopyText,
  onDownloadSvg,
}: {
  markdownTable: string
  onCopyText: (text: string) => void
  onDownloadSvg: (svg: string) => void
}) {
  const parsed = parseMarkdownTable(markdownTable)
  if (!parsed) return null
  return (
    <div className="inline-flex items-center gap-1.5 text-[11px]">
      <Button
        type="button"
        size="sm"
        variant="ghost"
        onClick={() => onCopyText(exportTableAsAlignedText(parsed))}
      >
        Copy text table
      </Button>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        onClick={() => onDownloadSvg(exportTableAsSvg(parsed))}
      >
        Export image
      </Button>
    </div>
  )
}
