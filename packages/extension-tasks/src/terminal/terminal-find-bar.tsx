import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronUp, X } from 'lucide-react'
import { Schema } from 'effect'
import { mutableArray, mutableStruct } from '@dovo/protocol'
import type { WorkspaceContextValue } from '@dovo/studio-core'
import { Input } from '@dovo/studio-ui'

const searchMatchSchema = mutableStruct({
  lineNumber: Schema.Number,
  line: Schema.String,
  matchStart: Schema.Number,
  matchEnd: Schema.Number,
})

const searchResponseSchema = mutableStruct({
  matches: mutableArray(searchMatchSchema),
})

export type TerminalFindMatch = Schema.Schema.Type<typeof searchMatchSchema>

/** Pure matcher for the terminal find keyboard shortcut: Cmd+F on macOS, Ctrl+Shift+F elsewhere. */
export function isTerminalFindShortcut(
  event: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>,
  mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform),
): boolean {
  if (event.altKey) return false
  if (event.key.toLowerCase() !== 'f') return false
  if (mac) return event.metaKey && !event.ctrlKey && !event.shiftKey
  return event.ctrlKey && event.shiftKey && !event.metaKey
}

export function TerminalFindBar({
  terminalId,
  focusRequest,
  request,
  onActiveMatch,
  onClose,
}: {
  terminalId: string
  /** Each new value focuses the field and selects its text. */
  focusRequest: number
  request: WorkspaceContextValue['request']
  /** Must be stable. The bar reports the match again whenever this changes. */
  onActiveMatch?: (match: TerminalFindMatch) => void
  onClose: () => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [matches, setMatches] = useState<TerminalFindMatch[]>([])
  const [index, setIndex] = useState(0)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [focusRequest])

  useEffect(() => {
    const trimmed = query.trim()
    if (!trimmed) {
      setMatches([])
      setIndex(0)
      return
    }
    let cancelled = false
    setLoading(true)
    const timer = window.setTimeout(() => {
      void request('/api/terminals/search', { terminalId, query: trimmed }, searchResponseSchema)
        .then((result) => {
          if (cancelled) return
          setMatches(result.matches)
          // Start at the newest match (bottom of scrollback), matching T3 Code ergonomics.
          setIndex(result.matches.length ? result.matches.length - 1 : 0)
        })
        .catch(() => {
          if (!cancelled) setMatches([])
        })
        .finally(() => {
          if (!cancelled) setLoading(false)
        })
    }, 90)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [query, request, terminalId])

  const step = useCallback(
    (delta: -1 | 1) => {
      if (!matches.length) return
      setIndex((current) => (current + delta + matches.length) % matches.length)
    },
    [matches.length],
  )

  const currentMatch = matches[index]

  useEffect(() => {
    if (currentMatch) onActiveMatch?.(currentMatch)
  }, [currentMatch, onActiveMatch])

  return (
    <div
      role="search"
      aria-label="Find in terminal"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        event.stopPropagation()
        onClose()
      }}
      className="absolute right-3 top-2 z-20 flex max-w-md flex-col gap-1 rounded-[var(--radius-overlay)] border border-border-hairline bg-surface-l4 text-ink-primary shadow-[var(--skin-shadow-elevation-2)] p-1.5 text-xs"
    >
      <div className="flex items-center gap-1">
        <Input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return
            event.preventDefault()
            step(event.shiftKey ? -1 : 1)
          }}
          placeholder="Find in terminal…"
          aria-label="Find in terminal"
          className="h-6 min-w-44 flex-1 px-2 text-xs"
        />
        <span className="min-w-12 text-center tabular-nums text-micro text-muted-foreground">
          {!query.trim()
            ? ''
            : loading
              ? '…'
              : matches.length
                ? `${index + 1}/${matches.length}`
                : '0/0'}
        </span>
        <button
          type="button"
          title="Previous match (Shift+Enter)"
          aria-label="Previous match"
          disabled={!matches.length}
          onClick={() => step(-1)}
          className="rounded p-1 hover:bg-control-hover disabled:opacity-40"
        >
          <ChevronUp className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          title="Next match (Enter)"
          aria-label="Next match"
          disabled={!matches.length}
          onClick={() => step(1)}
          className="rounded p-1 hover:bg-control-hover disabled:opacity-40"
        >
          <ChevronDown className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          title="Close find bar (Esc)"
          aria-label="Close find bar"
          onClick={onClose}
          className="rounded p-1 hover:bg-control-hover"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      {currentMatch && (
        <div className="truncate rounded bg-muted/60 px-2 py-0.5 font-mono text-micro text-muted-foreground">
          <span className="mr-1.5 text-foreground/70">L{currentMatch.lineNumber}:</span>
          {currentMatch.line.trim()}
        </div>
      )}
    </div>
  )
}
