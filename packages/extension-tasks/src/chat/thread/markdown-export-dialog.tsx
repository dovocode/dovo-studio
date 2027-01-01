import { useMemo, useState } from 'react'
import { Copy, Download, Printer } from 'lucide-react'
import type { ChatMessage, TaskTurn } from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'

export type ConversationExportScope = 'all' | 'assistant' | 'bookmarked' | 'last5' | 'last10'

export function filterMessagesForExport(
  messages: readonly ChatMessage[],
  scope: ConversationExportScope,
): readonly ChatMessage[] {
  if (scope === 'assistant') return messages.filter((message) => message.role === 'assistant')
  if (scope === 'bookmarked') return messages.filter((message) => message.bookmarked)
  if (scope === 'last5' || scope === 'last10') {
    const limit = scope === 'last5' ? 5 : 10
    let userTurns = 0
    let startIndex = 0
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i]?.role === 'user') {
        userTurns++
        if (userTurns >= limit) {
          startIndex = i
          break
        }
      }
    }
    return messages.slice(startIndex)
  }
  return messages
}

export function formatConversationMarkdown(options: {
  title: string
  messages: readonly ChatMessage[]
  turns?: readonly TaskTurn[]
  includeTimestamps: boolean
  includeTurnMeta: boolean
  scope?: ConversationExportScope
}): string {
  const { title, messages, turns = [], includeTimestamps, includeTurnMeta, scope = 'all' } = options
  const scopedMessages = filterMessagesForExport(messages, scope)
  const turnById = new Map(turns.map((turn) => [turn.id, turn]))
  const lines: string[] = [`# ${title || 'Conversation'}`, '']

  for (const message of scopedMessages) {
    const speaker = message.role === 'user' ? 'User' : 'Assistant'
    const stamp =
      includeTimestamps && message.createdAt
        ? ` (${new Date(message.createdAt).toLocaleString()})`
        : ''
    lines.push(`## ${speaker}${stamp}`, '')
    if (message.text.trim()) {
      lines.push(message.text.trim(), '')
    }
    if (message.attachments?.length) {
      lines.push(
        `Attachments: ${message.attachments.map((file) => `\`${file.name}\``).join(', ')}`,
        '',
      )
    }
    if (includeTurnMeta && message.role === 'assistant' && message.turnId) {
      const turn = turnById.get(message.turnId)
      if (turn) {
        const meta: string[] = []
        if (turn.provider) meta.push(`provider: ${turn.provider}`)
        if (turn.model) meta.push(`model: ${turn.model}`)
        if (turn.tokens !== undefined) meta.push(`tokens: ${turn.tokens.toLocaleString()}`)
        if (typeof turn.estimatedCostUsd === 'number' && turn.estimatedCostUsd > 0) {
          meta.push(`cost: ~$${turn.estimatedCostUsd.toFixed(4)}`)
        }
        if (turn.status && turn.status !== 'completed') meta.push(`status: ${turn.status}`)
        if (meta.length) {
          lines.push(`> _Turn details: ${meta.join(' · ')}_`, '')
        }
      }
    }
  }
  return `${lines.join('\n').trimEnd()}\n`
}

export function MarkdownExportDialog({
  open,
  onOpenChange,
  title,
  messages,
  turns,
  loading = false,
  error = '',
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  messages: readonly ChatMessage[]
  turns?: readonly TaskTurn[]
  loading?: boolean
  error?: string
}) {
  const uiText = useInterfaceText()
  const [includeTimestamps, setIncludeTimestamps] = useState(true)
  const [includeTurnMeta, setIncludeTurnMeta] = useState(true)
  const [scope, setScope] = useState<ConversationExportScope>('all')
  const [copied, setCopied] = useState(false)

  const scopedMessages = useMemo(() => filterMessagesForExport(messages, scope), [messages, scope])
  const markdown = useMemo(
    () =>
      formatConversationMarkdown({
        title,
        messages,
        turns,
        includeTimestamps,
        includeTurnMeta,
        scope,
      }),
    [title, messages, turns, includeTimestamps, includeTurnMeta, scope],
  )
  const wordCount = useMemo(
    () => (markdown.trim() ? markdown.trim().split(/\s+/).length : 0),
    [markdown],
  )
  const hasBookmarks = useMemo(() => messages.some((message) => message.bookmarked), [messages])

  const safeFilename = `${
    (title || 'conversation')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 60) || 'conversation'
  }.md`

  const handleCopy = () => {
    void copyTextToClipboard(markdown).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    })
  }

  const handleDownload = () => {
    const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = safeFilename
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const handlePrint = () => {
    onOpenChange(false)
    requestAnimationFrame(() => window.print())
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85dvh] max-w-2xl flex-col overflow-hidden">
        <DialogHeader className="shrink-0">
          <DialogTitle>{uiText('Export conversation')}</DialogTitle>
          <DialogDescription>
            {uiText(
              'Copy or download this thread as clean Markdown, or print with the print layout.',
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5 pb-1 text-xs">
          {(
            [
              ['all', 'Entire thread'],
              ['assistant', 'Assistant only'],
              ...(hasBookmarks ? ([['bookmarked', 'Bookmarked']] as const) : []),
              ['last5', 'Last 5 turns'],
              ['last10', 'Last 10 turns'],
            ] as const
          ).map(([id, label]) => (
            <Button
              key={id}
              type="button"
              size="sm"
              variant={scope === id ? 'secondary' : 'ghost'}
              aria-pressed={scope === id}
              className="h-6 px-2 text-micro"
              onClick={() => setScope(id)}
            >
              {label}
            </Button>
          ))}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-4 border-b border-border-hairline pb-2.5 text-xs">
          <label className="flex cursor-pointer items-center gap-2">
            <Checkbox
              checked={includeTimestamps}
              onCheckedChange={(checked) => setIncludeTimestamps(checked === true)}
            />
            <span>Include timestamps</span>
          </label>
          <label className="flex cursor-pointer items-center gap-2">
            <Checkbox
              checked={includeTurnMeta}
              onCheckedChange={(checked) => setIncludeTurnMeta(checked === true)}
            />
            <span>Include turn metadata &amp; tool summaries</span>
          </label>
          <span className="ml-auto text-micro tabular-nums text-muted-foreground">
            {scopedMessages.length} {scopedMessages.length === 1 ? 'message' : 'messages'} ·{' '}
            {wordCount.toLocaleString()} words · {markdown.length.toLocaleString()} chars
          </span>
        </div>
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
        <pre className="min-h-0 flex-1 overflow-auto rounded-md border border-border-hairline bg-surface-inset/50 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words">
          {loading ? 'Loading full conversation history…' : markdown}
        </pre>
        <DialogFooter className="shrink-0 flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" onClick={handlePrint}>
            <Printer className="size-3.5" />
            Print
          </Button>
          <Button type="button" variant="outline" size="sm" disabled={loading} onClick={handleCopy}>
            <Copy className="size-3.5" />
            {copied ? 'Copied' : 'Copy Markdown'}
          </Button>
          <Button type="button" size="sm" disabled={loading} onClick={handleDownload}>
            <Download className="size-3.5" />
            Download .md
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
