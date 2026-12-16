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

function parsePaletteQuery(raw: string): { scope?: PaletteScope; terms: string } {
  const trimmed = raw.trim().toLowerCase()
  const first = trimmed[0]
  if (first === '>') return { scope: 'command', terms: trimmed.slice(1).trim() }
  if (first === '#') return { scope: 'thread', terms: trimmed.slice(1).trim() }
  if (first === '@') return { scope: 'project', terms: trimmed.slice(1).trim() }
  if (first === '$') return { scope: 'terminal', terms: trimmed.slice(1).trim() }
  return { terms: trimmed }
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
          <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
            {command.category}
          </Badge>
        )}
        <span className="truncate">{command.title}</span>
        {command.subtitle && (
          <span className="hidden truncate text-[11px] font-normal text-ink-tertiary sm:inline">
            {command.subtitle}
          </span>
        )}
      </span>
      {command.shortcut && <Kbd className="shrink-0">{command.shortcut}</Kbd>}
    </Button>
  )
})

export function CommandPalette({
  open,
  onOpenChange,
  commands,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  commands: readonly StudioCommand[]
}) {
  const [query, setQuery] = useApplicationState(''),
    [selected, setSelected] = useApplicationState<string | undefined>(undefined)
  const origin = useRef<HTMLElement | null>(null)
  const executed = useRef(false)
  const { scope, terms } = parsePaletteQuery(query)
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
    if (!tokens.length && !parsedShared.status) return scoped.map((item) => item.command)
    const scored: Array<{ command: StudioCommand; score: number }> = []
    for (const { command, title, subtitle, category, aliases } of scoped) {
      if (parsedShared.status === 'needs-me') {
        const hay = `${title} ${subtitle} ${category}`
        if (!/needs you|approval|question|input|inbox/.test(hay)) continue
      }
      if (parsedShared.status === 'failed') {
        const hay = `${title} ${subtitle} ${category}`
        if (!/fail|error|broken/.test(hay)) continue
      }
      let score = tokens.length ? scoreCommand(title, subtitle, category, aliases, tokens) : 2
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
  }, [items, query, scope, terms])
  const index = Math.max(
    0,
    filtered.findIndex(({ id }) => id === selected),
  )
  const active = filtered[index]?.id
  useEffect(() => {
    if (open && active)
      document.getElementById(optionId(active))?.scrollIntoView({
        block: 'nearest',
      })
  }, [active, open, query])
  useEffect(() => {
    if (!open) {
      setQuery('')
      setSelected(undefined)
    }
  }, [open])
  const run = useCallback(
    (command: StudioCommand, secondary = false) => {
      executed.current = true
      if (secondary && command.runSecondary) command.runSecondary()
      else command.run()
      onOpenChange(false)
    },
    [onOpenChange],
  )
  const activeCommand = filtered[index]
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="gap-3 p-4"
        onOpenAutoFocus={() => {
          origin.current =
            document.activeElement instanceof HTMLElement ? document.activeElement : null
          executed.current = false
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          if (!executed.current && origin.current?.getClientRects().length) {
            origin.current.focus({
              preventScroll: true,
            })
          } else if (
            document.activeElement === document.body ||
            (event.currentTarget instanceof HTMLElement &&
              event.currentTarget.contains(document.activeElement))
          ) {
            document.querySelector<HTMLElement>('.studio-main')?.focus({
              preventScroll: true,
            })
          }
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
                      ? filtered.length - 1
                      : Math.max(
                          0,
                          Math.min(filtered.length - 1, index + (e.key === 'ArrowDown' ? 1 : -1)),
                        )
                setSelected(filtered[next]?.id)
              }
              if (e.key === 'Enter' && filtered[index]) {
                e.preventDefault()
                run(filtered[index], e.metaKey || e.ctrlKey)
              }
              if (
                (e.metaKey || e.ctrlKey) &&
                !e.shiftKey &&
                !e.altKey &&
                e.key.toLowerCase() === 'e' &&
                filtered[index]?.runSettle
              ) {
                e.preventDefault()
                executed.current = true
                filtered[index].runSettle()
                onOpenChange(false)
              }
            }}
          />
        </div>
        <div
          id="command-options"
          role="listbox"
          aria-label="Commands"
          className="max-h-80 space-y-0.5 overflow-y-auto overscroll-contain p-0.5"
        >
          {filtered.map((command) => (
            <CommandOption
              key={command.id}
              command={command}
              selected={command.id === active}
              select={setSelected}
              run={run}
            />
          ))}
          {!filtered.length && (
            <p className="p-4 text-xs text-ink-tertiary">No matching commands.</p>
          )}
        </div>
        <div
          aria-hidden="true"
          className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border-hairline pt-2 text-[0.6875rem] text-ink-tertiary"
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
