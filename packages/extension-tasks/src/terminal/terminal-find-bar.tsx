import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, ChevronDown, ChevronUp, Copy, X } from 'lucide-react'
import { Schema } from 'effect'
import { mutableArray, mutableStruct } from '@dovo/protocol'
import type { WorkspaceContextValue } from '@dovo/studio-core'
import { Input, Tooltip, TooltipContent, TooltipTrigger, cn } from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'

const FIND_HISTORY_STORAGE_KEY = 'dovo.terminal.findHistory.v1'
const MAX_FIND_HISTORY = 10

export function readTerminalFindHistory(): string[] {
  try {
    if (typeof localStorage === 'undefined') return []
    const parsed: unknown = JSON.parse(localStorage.getItem(FIND_HISTORY_STORAGE_KEY) ?? '[]')
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      .slice(0, MAX_FIND_HISTORY)
  } catch {
    return []
  }
}

export function pushTerminalFindHistory(history: readonly string[], query: string): string[] {
  const trimmed = query.trim()
  if (!trimmed) return [...history]
  const next = [trimmed, ...history.filter((entry) => entry !== trimmed)].slice(0, MAX_FIND_HISTORY)
  try {
    localStorage.setItem(FIND_HISTORY_STORAGE_KEY, JSON.stringify(next))
  } catch {
    // Ignore storage unavailability.
  }
  return next
}

export function collectMatchingTerminalLines(matches: readonly TerminalFindMatch[]): string {
  const seen = new Set<number>()
  const lines: string[] = []
  for (const match of matches) {
    if (seen.has(match.lineNumber)) continue
    seen.add(match.lineNumber)
    lines.push(match.line)
  }
  return lines.join('\n')
}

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
  event: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'> & {
    code?: string
  },
  mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform),
): boolean {
  if (event.altKey) return false
  if (event.key.toLowerCase() !== 'f' && event.code !== 'KeyF') return false
  if (mac) return event.metaKey && !event.ctrlKey && !event.shiftKey
  return event.ctrlKey && event.shiftKey && !event.metaKey
}

export function TerminalFindBar({
  terminalId,
  focusRequest,
  request,
  supportsSearchOptions = true,
  onActiveMatch,
  onClose,
}: {
  terminalId: string
  /** Each new value focuses the field and selects its text. */
  focusRequest: number
  request: WorkspaceContextValue['request']
  supportsSearchOptions?: boolean
  /** Must be stable. Reports active match or null when cleared/closed. */
  onActiveMatch?: (match: TerminalFindMatch | null) => void
  onClose: () => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [caseSensitive, setCaseSensitive] = useState(false)
  const [wholeWord, setWholeWord] = useState(false)
  const [useRegex, setUseRegex] = useState(false)
  const [regexError, setRegexError] = useState('')
  const [matches, setMatches] = useState<TerminalFindMatch[]>([])
  const [index, setIndex] = useState(0)
  const [loading, setLoading] = useState(false)
  const [history, setHistory] = useState<string[]>(readTerminalFindHistory)
  const [historyCursor, setHistoryCursor] = useState(-1)
  const [copiedMatches, setCopiedMatches] = useState(false)

  useEffect(() => {
    if (!copiedMatches) return
    const timer = setTimeout(() => setCopiedMatches(false), 1500)
    return () => clearTimeout(timer)
  }, [copiedMatches])

  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [focusRequest])

  useEffect(() => {
    const trimmed = query.trim()
    if (!trimmed) {
      setRegexError('')
      setMatches([])
      setIndex(0)
      onActiveMatch?.(null)
      return
    }
    if (useRegex) {
      try {
        new RegExp(trimmed)
        setRegexError('')
      } catch (cause) {
        setRegexError(cause instanceof Error ? cause.message : 'Invalid regular expression')
        setMatches([])
        setIndex(0)
        onActiveMatch?.(null)
        return
      }
    } else {
      setRegexError('')
    }
    let cancelled = false
    setLoading(true)
    const timer = window.setTimeout(() => {
      void request(
        '/api/terminals/search',
        {
          terminalId,
          query: trimmed,
          caseSensitive,
          ...(supportsSearchOptions ? { regex: useRegex, wholeWord } : {}),
        },
        searchResponseSchema,
      )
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
  }, [
    query,
    caseSensitive,
    wholeWord,
    useRegex,
    supportsSearchOptions,
    request,
    terminalId,
    onActiveMatch,
  ])

  const step = useCallback(
    (delta: -1 | 1) => {
      if (!matches.length) return
      setIndex((current) => (current + delta + matches.length) % matches.length)
    },
    [matches.length],
  )

  const currentMatch = matches[index] ?? null

  useEffect(() => {
    onActiveMatch?.(currentMatch)
  }, [currentMatch, onActiveMatch])

  const handleClose = () => {
    onActiveMatch?.(null)
    onClose()
  }

  return (
    <div
      role="search"
      aria-label="Find in terminal"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        event.stopPropagation()
        handleClose()
      }}
      className="absolute right-3 top-2 z-20 flex max-w-lg flex-col gap-1 rounded-[var(--radius-overlay)] border border-border-hairline bg-surface-l4 p-1.5 text-xs text-ink-primary shadow-[var(--skin-shadow-elevation-2)]"
    >
      <div className="flex items-center gap-1">
        <Input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value)
            setHistoryCursor(-1)
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              if (query.trim()) {
                setHistory((prev) => pushTerminalFindHistory(prev, query))
                setHistoryCursor(-1)
              }
              step(event.shiftKey ? -1 : 1)
              return
            }
            if (event.key === 'ArrowUp' && history.length > 0) {
              event.preventDefault()
              const nextCursor = Math.min(history.length - 1, historyCursor + 1)
              setHistoryCursor(nextCursor)
              setQuery(history[nextCursor] ?? '')
              return
            }
            if (event.key === 'ArrowDown' && historyCursor >= 0) {
              event.preventDefault()
              const nextCursor = historyCursor - 1
              setHistoryCursor(nextCursor)
              setQuery(nextCursor >= 0 ? (history[nextCursor] ?? '') : '')
            }
          }}
          placeholder="Find in terminal… (↑/↓ history)"
          aria-label="Find in terminal"
          className="h-6 min-w-44 flex-1 px-2 text-xs"
        />
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label="Match case"
              aria-pressed={caseSensitive}
              onClick={() => setCaseSensitive((prev) => !prev)}
              className={cn(
                'rounded px-1.5 py-0.5 font-mono text-micro hover:bg-control-hover',
                caseSensitive && 'bg-accent text-accent-foreground',
              )}
            >
              Aa
            </button>
          </TooltipTrigger>
          <TooltipContent>Match case</TooltipContent>
        </Tooltip>
        {supportsSearchOptions && (
          <>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label="Match whole word"
                  aria-pressed={wholeWord}
                  onClick={() => setWholeWord((prev) => !prev)}
                  className={cn(
                    'rounded px-1.5 py-0.5 font-mono text-micro hover:bg-control-hover',
                    wholeWord && 'bg-accent text-accent-foreground',
                  )}
                >
                  Ab
                </button>
              </TooltipTrigger>
              <TooltipContent>Match whole word</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label="Use regular expression"
                  aria-pressed={useRegex}
                  onClick={() => setUseRegex((prev) => !prev)}
                  className={cn(
                    'rounded px-1.5 py-0.5 font-mono text-micro hover:bg-control-hover',
                    useRegex && 'bg-accent text-accent-foreground',
                  )}
                >
                  .*
                </button>
              </TooltipTrigger>
              <TooltipContent>Use regular expression</TooltipContent>
            </Tooltip>
          </>
        )}
        <span className="min-w-12 text-center tabular-nums text-micro text-muted-foreground">
          {!query.trim()
            ? ''
            : loading
              ? '…'
              : matches.length
                ? `${index + 1}/${matches.length}`
                : '0/0'}
        </span>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label="Previous match"
              disabled={!matches.length}
              onClick={() => step(-1)}
              className="rounded p-1 hover:bg-control-hover disabled:opacity-40"
            >
              <ChevronUp className="h-3.5 w-3.5" />
            </button>
          </TooltipTrigger>
          <TooltipContent>Previous match (Shift+Enter)</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label="Next match"
              disabled={!matches.length}
              onClick={() => step(1)}
              className="rounded p-1 hover:bg-control-hover disabled:opacity-40"
            >
              <ChevronDown className="h-3.5 w-3.5" />
            </button>
          </TooltipTrigger>
          <TooltipContent>Next match (Enter)</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label={copiedMatches ? 'Matching lines copied' : 'Copy matching lines'}
              disabled={!matches.length}
              onClick={() => {
                const text = collectMatchingTerminalLines(matches)
                if (!text) return
                void copyTextToClipboard(text)
                  .then(() => setCopiedMatches(true))
                  .catch(() => undefined)
              }}
              className="rounded p-1 hover:bg-control-hover disabled:opacity-40"
            >
              {copiedMatches ? (
                <Check className="h-3.5 w-3.5 text-status-success" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
            </button>
          </TooltipTrigger>
          <TooltipContent>
            {copiedMatches ? 'Copied matching lines' : 'Copy matching lines'}
          </TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label="Close find bar"
              onClick={handleClose}
              className="rounded p-1 hover:bg-control-hover"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </TooltipTrigger>
          <TooltipContent>Close find bar (Esc)</TooltipContent>
        </Tooltip>
      </div>
      {regexError && (
        <div
          role="alert"
          className="truncate rounded bg-destructive/15 px-2 py-0.5 text-micro text-destructive"
        >
          {regexError}
        </div>
      )}
      {currentMatch && (
        <div className="truncate rounded bg-muted/60 px-2 py-0.5 font-mono text-micro text-muted-foreground">
          <span className="mr-1.5 text-foreground/70">L{currentMatch.lineNumber}:</span>
          {currentMatch.line.trim()}
        </div>
      )}
    </div>
  )
}
