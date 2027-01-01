import { useApplicationState } from '@dovo/studio-core/state'
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { parseLauncherQuery, parsePrSearchQuery } from '@dovo/protocol'
import {
  shortcutMac,
  updateAppPreferences,
  useAppPreferences,
  type StudioCommand,
} from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Pin, PinOff, Search, X } from 'lucide-react'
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

import {
  SCOPE_CHIPS,
  cyclePaletteScope,
  matchesStructuredStatus,
  orderEmptyPaletteCommands,
  paletteFrecencyBoost,
  parsePaletteQuery,
  readPaletteFrecency,
  recordPaletteFrecency,
  togglePinnedCommand,
  type FrecencyRecord,
} from './command-palette-query'
export {
  cyclePaletteScope,
  matchesStructuredStatus,
  orderEmptyPaletteCommands,
  paletteFrecencyBoost,
  parsePaletteQuery,
  readPaletteFrecency,
  recordPaletteFrecency,
  togglePinnedCommand,
}
const emptyPinnedCommands: readonly string[] = []
const ROW_HEIGHT_PX = 34
const VIRTUAL_THRESHOLD = 250
const VIRTUAL_OVERSCAN = 8

function highlightMatches(text: string, tokens: readonly string[]): ReactNode {
  if (!tokens.length || !text) return text
  const escaped = tokens
    .filter((t) => t.length >= 2)
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  if (!escaped.length) return text
  const regex = new RegExp(`(${escaped.join('|')})`, 'gi')
  const parts = text.split(regex)
  if (parts.length <= 1) return text
  return parts.map((part, i) =>
    i % 2 === 1 ? (
      <mark key={i} className="rounded-xs bg-primary/20 px-0.5 text-ink-primary">
        {part}
      </mark>
    ) : (
      part
    ),
  )
}

const CommandOption = memo(function CommandOption({
  command,
  selected,
  pinned,
  tokens,
  selectByPointer,
  togglePin,
  run,
}: {
  command: StudioCommand
  selected: boolean
  pinned: boolean
  tokens: readonly string[]
  selectByPointer: (id: string, x: number, y: number) => void
  togglePin: (id: string) => void
  run: (command: StudioCommand) => void
}) {
  return (
    <div
      className="group/cmd relative flex items-center gap-0.5"
      onMouseMove={(e) => selectByPointer(command.id, e.clientX, e.clientY)}
    >
      <Button
        id={optionId(command.id)}
        role="option"
        aria-selected={selected}
        variant="ghost"
        className={`relative min-w-0 flex-1 justify-between gap-2 rounded-[var(--radius-control)] border border-transparent px-2.5 text-xs ${selected ? 'bg-surface-selection text-ink-primary before:pointer-events-none before:absolute before:start-[2px] before:top-1/2 before:h-4 before:w-[2px] before:-translate-y-1/2 before:rounded-[var(--radius-pill)] before:bg-ink-accent' : 'text-ink-secondary hover:bg-control-hover hover:text-ink-primary'}`}
        onClick={() => run(command)}
      >
        <span className="flex min-w-0 items-center gap-2 truncate">
          {command.category && (
            <Badge variant="secondary" className="px-1.5 py-0 text-micro">
              {command.category}
            </Badge>
          )}
          <span className="truncate">{highlightMatches(command.title, tokens)}</span>
          {command.subtitle && (
            <span className="hidden truncate text-micro font-normal text-ink-tertiary sm:inline">
              {highlightMatches(command.subtitle, tokens)}
            </span>
          )}
        </span>
        {command.shortcut && <Kbd className="shrink-0">{command.shortcut}</Kbd>}
      </Button>
      <button
        type="button"
        aria-label={pinned ? `Unpin ${command.title}` : `Pin ${command.title}`}
        title={pinned ? 'Unpin command' : 'Pin to top (up to 5)'}
        className={`inline-flex size-7 shrink-0 items-center justify-center rounded-[var(--radius-sm)] transition-opacity hover:bg-control-hover hover:text-ink-primary focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-ring ${
          pinned
            ? 'text-ink-accent opacity-100'
            : 'text-ink-tertiary opacity-0 group-hover/cmd:opacity-100 group-focus-within/cmd:opacity-100'
        }`}
        onClick={(e) => {
          e.stopPropagation()
          togglePin(command.id)
        }}
      >
        {pinned ? (
          <PinOff aria-hidden="true" className="size-3" />
        ) : (
          <Pin aria-hidden="true" className="size-3" />
        )}
      </button>
    </div>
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
  const uiText = useInterfaceText()
  const mod = shortcutMac() ? '⌘' : 'Ctrl+'
  const { commandPalettePinnedIds = emptyPinnedCommands } = useAppPreferences([
    'commandPalettePinnedIds',
  ])
  const pinnedSet = useMemo(() => new Set(commandPalettePinnedIds), [commandPalettePinnedIds])
  const togglePin = useCallback(
    (id: string) => {
      const next = togglePinnedCommand(commandPalettePinnedIds, id)
      updateAppPreferences({ commandPalettePinnedIds: next })
    },
    [commandPalettePinnedIds],
  )
  const [query, setQuery] = useApplicationState(''),
    [selected, setSelected] = useApplicationState<string | undefined>(undefined),
    [frecency, setFrecency] = useApplicationState<Record<string, FrecencyRecord>>(() =>
      readPaletteFrecency(),
    )
  const executed = useRef(false)
  const lastPointer = useRef<{ x: number; y: number } | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const [scrollTop, setScrollTop] = useState(0)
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
  const { filtered, highlightTokens, emptySections } = useMemo(() => {
    const prQuery = parsePrSearchQuery(query)
    const parsedShared = parseLauncherQuery(query)
    const effectivePrNumber = prQuery?.number ?? parsedShared.prNumber
    const scoped =
      scope && !prQuery && parsedShared.prNumber === undefined
        ? items.filter((item) => {
            if (item.kind === scope) return true
            // Fall back cleanly when commands carry category/alias metadata instead of an explicit kind.
            if (scope === 'pr')
              return item.category.startsWith('pr') || item.aliases?.includes('pr')
            if (scope === 'issue')
              return item.category.includes('issue') || item.aliases?.includes('issue')
            if (scope === 'artifact')
              return item.category.includes('artifact') || item.aliases?.includes('artifact')
            if (scope === 'automation')
              return (
                item.category.includes('automation') ||
                item.aliases?.includes('automation') ||
                item.aliases?.includes('job')
              )
            if (scope === 'setting')
              return (
                item.category.includes('setting') ||
                item.command.id.includes('setting') ||
                item.aliases?.includes('settings')
              )
            return false
          })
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
      const grouped = orderEmptyPaletteCommands(
        scoped.map((item) => item.command),
        commandPalettePinnedIds,
        frecency,
      )
      return {
        filtered: grouped.ordered,
        highlightTokens: tokens,
        emptySections: {
          pinnedCount: grouped.pinned.length,
          recentCount: grouped.recent.length,
        },
      }
    }
    const now = Date.now()
    const scored: Array<{ command: StudioCommand; score: number }> = []
    for (const { command, title, subtitle, category, aliases } of scoped) {
      const hay = `${title} ${subtitle} ${category} ${(aliases ?? []).join(' ')}`
      if (effectiveStatus && !matchesStructuredStatus(command, hay, effectiveStatus)) continue
      let score = tokens.length ? scoreCommand(title, subtitle, category, aliases, tokens) : 2
      if (score > 0) score += paletteFrecencyBoost(frecency[command.id], now)
      if (score > 0 && pinnedSet.has(command.id)) score += 3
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
    return {
      filtered: scored.map((entry) => entry.command),
      highlightTokens: tokens,
      emptySections: null,
    }
  }, [items, query, scope, statusFilter, terms, frecency, commandPalettePinnedIds, pinnedSet])
  const activeScopeChip = useMemo(
    () => (scope ? SCOPE_CHIPS.find((chip) => chip.scope === scope) : undefined),
    [scope],
  )
  const applyScope = useCallback(
    (nextScope: typeof scope) => {
      const nextChip = nextScope ? SCOPE_CHIPS.find((chip) => chip.scope === nextScope) : undefined
      const suffix = [statusFilter ? `status:${statusFilter}` : '', terms].filter(Boolean).join(' ')
      setQuery(nextChip ? `${nextChip.prefix}${suffix ? ` ${suffix}` : ''}` : suffix)
      setSelected(undefined)
      setScrollTop(0)
      if (listRef.current) listRef.current.scrollTop = 0
    },
    [setQuery, setSelected, statusFilter, terms],
  )
  const results = useMemo(() => [...filtered, ...knowledge], [filtered, knowledge])
  const index = Math.max(
    0,
    results.findIndex(({ id }) => id === selected),
  )
  const active = results[index]?.id
  const useVirtual = results.length > VIRTUAL_THRESHOLD
  const viewportHeight = 320
  const startIndex = useVirtual
    ? Math.max(0, Math.floor(scrollTop / ROW_HEIGHT_PX) - VIRTUAL_OVERSCAN)
    : 0
  const endIndex = useVirtual
    ? Math.min(
        results.length,
        Math.ceil((scrollTop + viewportHeight) / ROW_HEIGHT_PX) + VIRTUAL_OVERSCAN,
      )
    : results.length
  const visibleResults = useVirtual ? results.slice(startIndex, endIndex) : results

  useEffect(() => {
    if (!open || !active) return
    if (useVirtual && listRef.current) {
      const top = index * ROW_HEIGHT_PX
      const bottom = top + ROW_HEIGHT_PX
      const viewTop = listRef.current.scrollTop
      const viewBottom = viewTop + listRef.current.clientHeight
      if (top < viewTop) listRef.current.scrollTop = top
      else if (bottom > viewBottom)
        listRef.current.scrollTop = Math.max(0, bottom - listRef.current.clientHeight)
      return
    }
    document.getElementById(optionId(active))?.scrollIntoView({
      block: 'nearest',
    })
  }, [active, index, open, query, useVirtual])

  useEffect(() => {
    if (open) {
      executed.current = false
      lastPointer.current = null
      setScrollTop(0)
    } else {
      setQuery('')
      setSelected(undefined)
    }
  }, [open, setQuery, setSelected])

  const selectByPointer = useCallback(
    (id: string, x: number, y: number) => {
      const prev = lastPointer.current
      if (prev && Math.abs(x - prev.x) < 3 && Math.abs(y - prev.y) < 3) return
      lastPointer.current = { x, y }
      setSelected(id)
    },
    [setSelected],
  )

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
        <div className="space-y-2">
          <div className="relative flex items-center rounded-[var(--radius-control)] border border-border-default bg-surface-l2 has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-border-focus">
            <Search
              aria-hidden="true"
              className="pointer-events-none ms-3 size-3.5 shrink-0 text-ink-tertiary"
            />
            {activeScopeChip && (
              <span className="ms-1.5 inline-flex shrink-0 items-center gap-1 rounded-full border border-primary/40 bg-primary/15 px-2 py-0.5 text-micro font-medium text-ink-primary">
                <span>{activeScopeChip.label}</span>
                <button
                  type="button"
                  aria-label={`Remove ${activeScopeChip.label} scope`}
                  className="rounded-full p-0.5 hover:bg-primary/20"
                  onClick={() => applyScope(undefined)}
                >
                  <X aria-hidden="true" className="size-2.5" />
                </button>
              </span>
            )}
            <Input
              className="border-0 bg-transparent ps-2 shadow-none focus-visible:shadow-none focus-visible:outline-none"
              aria-label="Search commands"
              placeholder={
                activeScopeChip
                  ? `Search ${activeScopeChip.label.toLowerCase()}…`
                  : 'What would you like to do? (Tab to switch scope)'
              }
              value={query}
              role="combobox"
              aria-expanded={open}
              aria-controls="command-options"
              aria-activedescendant={active ? optionId(active) : undefined}
              onChange={(e) => {
                setQuery(e.target.value)
                setSelected(undefined)
                setScrollTop(0)
                if (listRef.current) listRef.current.scrollTop = 0
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229 || e.defaultPrevented) return
                if (e.key === 'Tab' && !e.metaKey && !e.ctrlKey && !e.altKey) {
                  e.preventDefault()
                  applyScope(cyclePaletteScope(scope, e.shiftKey ? -1 : 1))
                  return
                }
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
                  setFrecency(recordPaletteFrecency(results[index].id))
                  results[index].runSettle()
                  onOpenChange(false)
                }
              }}
            />
          </div>
          <div
            className="grid grid-cols-2 gap-1 min-[400px]:grid-cols-4"
            role="group"
            aria-label="Search scopes"
          >
            {SCOPE_CHIPS.map((chip) => {
              const isSelected = scope === chip.scope
              return (
                <button
                  key={chip.scope}
                  type="button"
                  aria-pressed={isSelected}
                  className={`rounded-full border px-2 py-0.5 text-micro transition-colors ${
                    isSelected
                      ? 'border-primary/50 bg-primary/15 text-ink-primary'
                      : 'border-border-hairline text-ink-tertiary hover:bg-control-hover hover:text-ink-primary'
                  }`}
                  onClick={() => {
                    setQuery(isSelected ? terms : `${chip.prefix}${terms ? ` ${terms}` : ''}`)
                    setSelected(undefined)
                  }}
                >
                  {chip.label}
                </button>
              )
            })}
          </div>
        </div>
        <div
          ref={listRef}
          id="command-options"
          role="listbox"
          aria-label="Commands"
          onScroll={(e) => {
            if (useVirtual) setScrollTop(e.currentTarget.scrollTop)
          }}
          className="min-h-0 max-h-80 flex-1 overflow-y-auto overscroll-contain p-0.5"
        >
          {useVirtual ? (
            <div style={{ height: results.length * ROW_HEIGHT_PX, position: 'relative' }}>
              <div
                style={{
                  transform: `translateY(${startIndex * ROW_HEIGHT_PX}px)`,
                  position: 'absolute',
                  insetInline: 0,
                  top: 0,
                }}
                className="space-y-0.5"
              >
                {visibleResults.map((command) => (
                  <CommandOption
                    key={command.id}
                    command={command}
                    selected={command.id === active}
                    pinned={pinnedSet.has(command.id)}
                    tokens={highlightTokens}
                    selectByPointer={selectByPointer}
                    togglePin={togglePin}
                    run={run}
                  />
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-0.5">
              {visibleResults.map((command, idx) => {
                const pinnedCount = emptySections?.pinnedCount ?? 0
                const recentCount = emptySections?.recentCount ?? 0
                const showPinnedHeader = emptySections && pinnedCount > 0 && idx === 0
                const showRecentHeader = emptySections && recentCount > 0 && idx === pinnedCount
                const showAllHeader =
                  emptySections &&
                  (pinnedCount > 0 || recentCount > 0) &&
                  idx === pinnedCount + recentCount
                return (
                  <div key={command.id}>
                    {showPinnedHeader && (
                      <p className="px-2.5 pb-0.5 pt-1 text-micro font-medium text-ink-tertiary">
                        {uiText('Pinned')}
                      </p>
                    )}
                    {showRecentHeader && (
                      <p className="px-2.5 pb-0.5 pt-1.5 text-micro font-medium text-ink-tertiary">
                        Recent
                      </p>
                    )}
                    {showAllHeader && (
                      <p className="px-2.5 pb-0.5 pt-1.5 text-micro font-medium text-ink-tertiary">
                        All commands
                      </p>
                    )}
                    <CommandOption
                      command={command}
                      selected={command.id === active}
                      pinned={pinnedSet.has(command.id)}
                      tokens={highlightTokens}
                      selectByPointer={selectByPointer}
                      togglePin={togglePin}
                      run={run}
                    />
                  </div>
                )
              })}
            </div>
          )}
          {!results.length && (
            <p className="p-4 text-xs text-ink-tertiary">No matching commands.</p>
          )}
        </div>
        <div
          aria-hidden="true"
          className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border-hairline pt-2 text-micro text-ink-tertiary"
        >
          <span>↑ ↓ Navigate</span>
          <span>Tab Scope</span>
          <span>↵ Run</span>
          {activeCommand?.runSecondary && (
            <span>
              {mod}↵ {activeCommand.secondaryHint ?? 'Split'}
            </span>
          )}
          {activeCommand?.runSettle && <span>{mod}E Settle</span>}
          <span className="hidden sm:inline">
            # Threads · @ Projects · pr: · issue: · auto: · setting:
          </span>
          <span className="ms-auto">Esc Close</span>
        </div>
      </DialogContent>
    </Dialog>
  )
}
