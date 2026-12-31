import { useApplicationState } from '@dovo/studio-core/state'
import { memo, useCallback, useEffect, useMemo, useRef } from 'react'
import { parseLauncherQuery, parsePrSearchQuery } from '@dovo/protocol'
import type { StudioCommand } from '@dovo/studio-core'
import { Search } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  Input,
  Button,
  Badge,
  Kbd,
} from '@dovo/studio-ui'

function optionId(id: string) {
  return `command-option-${encodeURIComponent(id)}`
}

function fuzzyTokenMatch(haystack: string, token: string): number {
  const index = haystack.indexOf(token)
  if (index === 0) return 3
  if (index > 0) return haystack[index - 1] === ' ' || haystack[index - 1] === ':' ? 2 : 1
  let cursor = 0
  for (let i = 0; i < token.length; i++) {
    const found = haystack.indexOf(token[i]!, cursor)
    if (found < 0) return 0
    cursor = found + 1
  }
  return 0.5
}

function scoreCommand(
  title: string,
  subtitle: string,
  category: string,
  aliases: readonly string[] | undefined,
  tokens: readonly string[],
): number {
  if (!tokens.length) return 1
  let total = 0
  for (const token of tokens) {
    const titleScore = fuzzyTokenMatch(title, token)
    if (titleScore > 0) {
      total += titleScore * 4
      continue
    }
    const subtitleScore = subtitle ? fuzzyTokenMatch(subtitle, token) : 0
    if (subtitleScore > 0) {
      total += subtitleScore * 2.5
      continue
    }
    const categoryScore = category ? fuzzyTokenMatch(category, token) : 0
    if (categoryScore > 0) {
      total += categoryScore * 2
      continue
    }
    const aliasScore =
      aliases?.reduce((best, alias) => Math.max(best, fuzzyTokenMatch(alias, token)), 0) ?? 0
    if (aliasScore > 0) {
      total += aliasScore
      continue
    }
    return 0
  }
  return total
}

type PaletteScope = NonNullable<StudioCommand['kind']>

const PALETTE_FRECENCY_KEY = 'dovo:palette-frecency:v1'

type FrecencyRecord = { count: number; lastUsedAt: number }

export function readPaletteFrecency(): Record<string, FrecencyRecord> {
  try {
    if (typeof localStorage === 'undefined') return {}
    const raw = localStorage.getItem(PALETTE_FRECENCY_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: Record<string, FrecencyRecord> = {}
    for (const [id, entry] of Object.entries(parsed as Record<string, unknown>)) {
      if (
        entry &&
        typeof entry === 'object' &&
        typeof (entry as { count?: unknown }).count === 'number' &&
        typeof (entry as { lastUsedAt?: unknown }).lastUsedAt === 'number'
      ) {
        out[id] = {
          count: (entry as FrecencyRecord).count,
          lastUsedAt: (entry as FrecencyRecord).lastUsedAt,
        }
      }
    }
    return out
  } catch {
    return {}
  }
}

export function recordPaletteFrecency(
  id: string,
  now = Date.now(),
): Record<string, FrecencyRecord> {
  const current = readPaletteFrecency()
  const prev = current[id]
  const next: Record<string, FrecencyRecord> = {
    ...current,
    [id]: { count: (prev?.count ?? 0) + 1, lastUsedAt: now },
  }
  const entries = Object.entries(next)
    .sort((a, b) => b[1].lastUsedAt - a[1].lastUsedAt)
    .slice(0, 120)
  const bounded = Object.fromEntries(entries)
  try {
    localStorage.setItem(PALETTE_FRECENCY_KEY, JSON.stringify(bounded))
  } catch {
    // Storage quota errors must never block command execution.
  }
  return bounded
}

export function paletteFrecencyBoost(record: FrecencyRecord | undefined, now = Date.now()): number {
  if (!record || record.count <= 0) return 0
  const ageHours = Math.max(0, (now - record.lastUsedAt) / 3_600_000)
  return Math.min(8, Math.log2(record.count + 1) * 2.5 * Math.exp(-ageHours / 72))
}

function parsePaletteQuery(raw: string): {
  scope?: PaletteScope
  statusFilter?: string
  terms: string
} {
  const trimmed = raw.trim().toLowerCase()
  const first = trimmed[0]
  let scope: PaletteScope | undefined
  let rest = trimmed
  if (first === '>') {
    scope = 'command'
    rest = trimmed.slice(1).trim()
  } else if (first === '#') {
    scope = 'thread'
    rest = trimmed.slice(1).trim()
  } else if (first === '@') {
    scope = 'project'
    rest = trimmed.slice(1).trim()
  } else if (first === '$') {
    scope = 'terminal'
    rest = trimmed.slice(1).trim()
  }
  const statusMatch = rest.match(
    /\bstatus:(running|review|done|failed|needs-me|waiting|archived)\b/,
  )
  const statusFilter = statusMatch?.[1]
  const terms = statusMatch ? rest.replace(statusMatch[0], ' ').replace(/\s+/g, ' ').trim() : rest
  return { scope, statusFilter, terms }
}

const CommandOption = memo(function CommandOption({
  command,
  selected,
  select,
  run,
}: {
  command: StudioCommand
  selected: boolean
  select: (id: string) => void
  run: (command: StudioCommand) => void
}) {
  return (
    <Button
      id={optionId(command.id)}
      role="option"
      aria-selected={selected}
      onMouseMove={() => select(command.id)}
      variant="ghost"
      className={`relative w-full justify-between gap-2 rounded-[var(--radius-control)] border border-transparent px-2.5 text-xs ${selected ? 'bg-surface-selection text-ink-primary before:pointer-events-none before:absolute before:left-[2px] before:top-1/2 before:h-4 before:w-[2px] before:-translate-y-1/2 before:rounded-[var(--radius-pill)] before:bg-ink-accent' : 'text-ink-secondary hover:bg-control-hover hover:text-ink-primary'}`}
      onClick={() => run(command)}
    >
      <span className="flex min-w-0 items-center gap-2 truncate">
        {command.category && (
          <Badge variant="secondary" className="px-1.5 py-0 text-micro">
            {command.category}
          </Badge>
        )}
        <span className="truncate">{command.title}</span>
        {command.subtitle && (
          <span className="hidden truncate text-micro font-normal text-ink-tertiary sm:inline">
            {command.subtitle}
          </span>
        )}
      </span>
      {command.shortcut && <Kbd className="shrink-0">{command.shortcut}</Kbd>}
    </Button>
  )
})

const noResults: readonly StudioCommand[] = []

type KnowledgeSearch = (query: string) => Promise<readonly StudioCommand[]>

/** Waits for a pause in typing and drops an answer once the query or the computer has changed. */
function useKnowledgeResults(
  search: KnowledgeSearch | undefined,
  query: string,
): readonly StudioCommand[] {
  const [found, setFound] = useApplicationState<
    { search: KnowledgeSearch; query: string; commands: readonly StudioCommand[] } | undefined
  >(undefined)
  useEffect(() => {
    if (!search || !query) return
    let current = true
    const timer = setTimeout(() => {
      search(query).then(
        (commands) => {
          if (current) setFound({ search, query, commands })
        },
        // Commands stay usable when the computer does not answer.
        () => undefined,
      )
    }, 250)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [search, query, setFound])
  return query && found?.query === query && found.search === search ? found.commands : noResults
}

export function CommandPalette({
  open,
  onOpenChange,
  commands,
  searchKnowledge,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  commands: readonly StudioCommand[]
  /** Saved project knowledge, listed below the commands. Leave out for an older computer. */
  searchKnowledge?: KnowledgeSearch
}) {
  const [query, setQuery] = useApplicationState(''),
    [selected, setSelected] = useApplicationState<string | undefined>(undefined),
    [frecency, setFrecency] = useApplicationState<Record<string, FrecencyRecord>>(() =>
      readPaletteFrecency(),
    )
  const executed = useRef(false)
  const { scope, statusFilter, terms } = parsePaletteQuery(query)
  const knowledge = useKnowledgeResults(
    searchKnowledge,
    open && !scope && !statusFilter && terms.length >= 3 ? terms : '',
  )
  const items = useMemo(
    () =>
      commands.map((command) => ({
        command,
        kind: command.kind ?? 'command',
        title: command.title.toLowerCase(),
        subtitle: command.subtitle?.toLowerCase() ?? '',
        category: command.category?.toLowerCase() ?? '',
        aliases: command.aliases?.map((alias) => alias.toLowerCase()),
      })),
    [commands],
  )
  const filtered = useMemo(() => {
    const prQuery = parsePrSearchQuery(query)
    const parsedShared = parseLauncherQuery(query)
    const effectivePrNumber = prQuery?.number ?? parsedShared.prNumber
    const scoped =
      scope && !prQuery && parsedShared.prNumber === undefined
        ? items.filter((item) => item.kind === scope)
        : items
    const baseText = parsedShared.chips.length > 0 ? parsedShared.text : terms
    const tokens = prQuery
      ? [
          ...(prQuery.repoSlug ? [prQuery.repoSlug] : []),
          ...(prQuery.number !== undefined ? [String(prQuery.number)] : []),
        ]
      : [
          ...(effectivePrNumber !== undefined ? [String(effectivePrNumber)] : []),
          ...(parsedShared.computer ? [parsedShared.computer] : []),
          ...(baseText ? baseText.toLowerCase().split(/\s+/).filter(Boolean) : []),
        ]
    const effectiveStatus = statusFilter ?? parsedShared.status
    if (!tokens.length && !effectiveStatus) {
      return scoped.map((item) => item.command)
    }
    const now = Date.now()
    const scored: Array<{ command: StudioCommand; score: number }> = []
    for (const { command, title, subtitle, category, aliases } of scoped) {
      const hay = `${title} ${subtitle} ${category} ${(aliases ?? []).join(' ')}`
      if (effectiveStatus === 'needs-me' || effectiveStatus === 'waiting') {
        if (!/needs you|approval|question|input|inbox|waiting/.test(hay)) continue
      } else if (effectiveStatus === 'failed') {
        if (!/fail|error|broken/.test(hay)) continue
      } else if (effectiveStatus === 'running') {
        if (!/\brunning\b|\bworking\b|\bactive\b/.test(hay)) continue
      } else if (effectiveStatus === 'review') {
        if (!/\breview\b|\bready\b/.test(hay)) continue
      } else if (effectiveStatus === 'done') {
        if (!/\bdone\b|\bcompleted\b|\bfinished\b/.test(hay)) continue
      } else if (effectiveStatus === 'archived') {
        if (!/\barchived\b/.test(hay)) continue
      }
      let score = tokens.length ? scoreCommand(title, subtitle, category, aliases, tokens) : 2
      if (score > 0) score += paletteFrecencyBoost(frecency[command.id], now)
      if (effectivePrNumber !== undefined && score > 0) {
        if (
          title.includes(`#${effectivePrNumber}`) ||
          subtitle.includes(`#${effectivePrNumber}`) ||
          aliases?.some(
            (a) => a.includes(`#${effectivePrNumber}`) || a.includes(`/pull/${effectivePrNumber}`),
          )
        ) {
          score += 10
        }
      }
      if (score > 0) scored.push({ command, score })
    }
    scored.sort((a, b) => b.score - a.score)
    return scored.map((entry) => entry.command)
  }, [items, query, scope, statusFilter, terms, frecency])
  const results = useMemo(() => [...filtered, ...knowledge], [filtered, knowledge])
  const index = Math.max(
    0,
    results.findIndex(({ id }) => id === selected),
  )
  const active = results[index]?.id
  useEffect(() => {
    if (open && active)
      document.getElementById(optionId(active))?.scrollIntoView({
        block: 'nearest',
      })
  }, [active, open, query])
  useEffect(() => {
    if (open) executed.current = false
    else {
      setQuery('')
      setSelected(undefined)
    }
  }, [open])
  const run = useCallback(
    (command: StudioCommand, secondary = false) => {
      executed.current = true
      setFrecency(recordPaletteFrecency(command.id))
      if (secondary && command.runSecondary) command.runSecondary()
      else command.run()
      onOpenChange(false)
    },
    [onOpenChange, setFrecency],
  )
  const palette = useRef<HTMLDivElement>(null)
  const activeCommand = results[index]
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        ref={palette}
        className="flex flex-col gap-3 overflow-hidden p-4"
        finalFocus={() => {
          if (!executed.current) return null
          const focused = document.activeElement
          if (
            focused instanceof HTMLElement &&
            focused !== document.body &&
            !palette.current?.contains(focused)
          )
            return focused
          return document.querySelector<HTMLElement>('.studio-main')
        }}
      >
        <DialogHeader>
          <DialogTitle className="text-sm">Commands</DialogTitle>
          <DialogDescription className="sr-only">
            Search commands contributed by extensions.
          </DialogDescription>
        </DialogHeader>
        <div className="relative">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-ink-tertiary"
          />
          <Input
            className="pl-9"
            aria-label="Search commands"
            placeholder="What would you like to do?"
            value={query}
            role="combobox"
            aria-expanded={open}
            aria-controls="command-options"
            aria-activedescendant={active ? optionId(active) : undefined}
            onChange={(e) => {
              setQuery(e.target.value)
              setSelected(undefined)
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229 || e.defaultPrevented) return
              if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
                e.preventDefault()
                const next =
                  e.key === 'Home'
                    ? 0
                    : e.key === 'End'
                      ? results.length - 1
                      : Math.max(
                          0,
                          Math.min(results.length - 1, index + (e.key === 'ArrowDown' ? 1 : -1)),
                        )
                setSelected(results[next]?.id)
              }
              if (e.key === 'Enter' && results[index]) {
                e.preventDefault()
                run(results[index], e.metaKey || e.ctrlKey)
              }
              if (
                (e.metaKey || e.ctrlKey) &&
                !e.shiftKey &&
                !e.altKey &&
                e.key.toLowerCase() === 'e' &&
                results[index]?.runSettle
              ) {
                e.preventDefault()
                executed.current = true
                results[index].runSettle()
                onOpenChange(false)
              }
            }}
          />
        </div>
        <div
          id="command-options"
          role="listbox"
          aria-label="Commands"
          className="min-h-0 max-h-80 flex-1 space-y-0.5 overflow-y-auto overscroll-contain p-0.5"
        >
          {results.map((command) => (
            <CommandOption
              key={command.id}
              command={command}
              selected={command.id === active}
              select={setSelected}
              run={run}
            />
          ))}
          {!results.length && (
            <p className="p-4 text-xs text-ink-tertiary">No matching commands.</p>
          )}
        </div>
        <div
          aria-hidden="true"
          className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border-hairline pt-2 text-micro text-ink-tertiary"
        >
          <span>↑ ↓ Navigate</span>
          <span>↵ Run</span>
          {activeCommand?.runSecondary && <span>⌘↵ {activeCommand.secondaryHint ?? 'Split'}</span>}
          {activeCommand?.runSettle && <span>⌘E Settle</span>}
          <span className="hidden sm:inline">
            # Threads · @ Projects · $ Terminals · &gt; Commands
          </span>
          <span className="ml-auto">Esc Close</span>
        </div>
      </DialogContent>
    </Dialog>
  )
}
