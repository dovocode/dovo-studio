import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useApplicationState } from '@dovo/studio-core/state'
import { Children, isValidElement, useId, type KeyboardEvent, type ReactNode } from 'react'
import * as Popover from './components/ui/popover'
import { Check, ChevronDown } from 'lucide-react'
import { Button } from './components/ui/button'
import { SearchField } from './search-field'
import { cn } from './lib/utils'
function textContent(children: ReactNode): string {
  return Children.toArray(children)
    .map((child) =>
      isValidElement<{
        children?: ReactNode
      }>(child)
        ? textContent(child.props.children)
        : typeof child === 'string' || typeof child === 'number' || typeof child === 'bigint'
          ? String(child)
          : '',
    )
    .join('')
}
function choices(children: ReactNode): {
  value: string
  label: string
  disabled: boolean
}[] {
  return Children.toArray(children).flatMap((child) => {
    if (
      !isValidElement<{
        value?: string
        disabled?: boolean
        children?: ReactNode
      }>(child)
    )
      return []
    if (child.type !== 'option') return choices(child.props.children)
    return [
      {
        value: child.props.value ?? textContent(child.props.children),
        label: textContent(child.props.children),
        disabled: !!child.props.disabled,
      },
    ]
  })
}

/** Lists longer than this get a search field; shorter ones fit on screen without it. */
const searchThreshold = 8

// Scroll only the results, keeping the search field in place.
function revealOption(node: HTMLButtonElement | null) {
  const list = node?.parentElement
  if (!node || !list) return
  const row = node.getBoundingClientRect()
  const viewport = list.getBoundingClientRect()
  if (row.top < viewport.top) list.scrollTop -= viewport.top - row.top
  else if (row.bottom > viewport.bottom) list.scrollTop += row.bottom - viewport.bottom
}

/** The popover gets its final height just after it opens, so bring the active option back then. */
function revealOnResize(list: HTMLDivElement | null) {
  if (!list) return
  const observer = new ResizeObserver(() =>
    revealOption(list.querySelector<HTMLButtonElement>('[data-active]')),
  )
  observer.observe(list)
  return () => observer.disconnect()
}

/** Selection anchored to its field, with the same option markup used by simple form fields. */
export function ChoicePicker({
  value,
  onValueChange,
  children,
  icons,
  disabled,
  className,
  'aria-label': label = 'Choose an option',
}: {
  value: string
  onValueChange: (value: string) => void
  children: ReactNode
  icons?: Readonly<Record<string, ReactNode>>
  disabled?: boolean
  className?: string
  'aria-label'?: string
}) {
  const uiText = useInterfaceText()

  const [open, setOpen] = useApplicationState(false)
  const [query, setQuery] = useApplicationState('')
  const [active, setActive] = useApplicationState<string | null>(null)
  const id = useId()
  const options = choices(children)
  const filtered = options.filter((option) =>
    `${option.label} ${option.value}`.toLowerCase().includes(query.trim().toLowerCase()),
  )
  const searchable = options.length > searchThreshold
  const available = filtered.filter((option) => !option.disabled)
  const current = available.find((option) => option.value === active) ?? available[0]
  const choose = (next: string) => {
    onValueChange(next)
    setOpen(false)
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    const index = current ? available.indexOf(current) : 0
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault()
      const next =
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? available.length - 1
            : (index + (event.key === 'ArrowDown' ? 1 : -1) + available.length) % available.length
      const option = available[next]
      if (option) setActive(option.value)
    } else if (event.key === 'Enter' || (event.key === ' ' && !searchable)) {
      event.preventDefault()
      if (current) choose(current.value)
    } else if (!searchable && event.key.length === 1 && !event.ctrlKey && !event.metaKey) {
      const letter = event.key.toLowerCase()
      const match = [...available.slice(index + 1), ...available.slice(0, index + 1)].find(
        (option) => option.label.toLowerCase().startsWith(letter),
      )
      if (match) setActive(match.value)
    }
  }
  const activeOption = current ? `${id}-${options.indexOf(current)}` : undefined
  return (
    // Modal keeps wheel scrolling and focus working when the field itself sits in a dialog.
    <Popover.Root
      modal
      open={open && !disabled}
      onOpenChange={(next) => {
        setOpen(next)
        setQuery('')
        setActive(value)
      }}
    >
      <Popover.Trigger asChild>
        <Button
          type="button"
          variant="outline"
          disabled={disabled}
          aria-label={label}
          aria-describedby={`${id}-value`}
          data-value={value}
          data-choice-picker=""
          className={cn('w-full min-w-0 justify-between font-normal', className)}
        >
          {icons?.[value] && (
            <span className="shrink-0" aria-hidden="true">
              {icons[value]}
            </span>
          )}
          <span id={`${id}-value`} className="min-w-0 flex-1 truncate text-left">
            {options.find((option) => option.value === value)?.label ??
              (value || uiText('Choose…'))}
          </span>
          <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
        </Button>
      </Popover.Trigger>
      <Popover.Content
        aria-label={label}
        align="start"
        sideOffset={4}
        collisionPadding={8}
        className="studio-menu-surface relative flex max-h-[min(22rem,var(--available-height))] w-[max(var(--anchor-width),13rem)] max-w-[min(26rem,calc(100vw-1rem))] flex-col p-1 outline-none"
        initialFocus={searchable ? '[role="combobox"]' : () => document.getElementById(id)}
      >
        {searchable && (
          <SearchField
            role="combobox"
            aria-label={`Search ${label.toLowerCase()}`}
            aria-expanded="true"
            aria-controls={id}
            aria-autocomplete="list"
            aria-activedescendant={activeOption}
            placeholder={uiText('Search…')}
            containerClassName="mb-1 shrink-0"
            value={query}
            onValueChange={(next) => {
              setQuery(next)
              setActive(null)
            }}
            onKeyDown={onKeyDown}
          />
        )}
        <div
          ref={revealOnResize}
          id={id}
          role="listbox"
          aria-label={label}
          tabIndex={searchable ? -1 : 0}
          aria-activedescendant={searchable ? undefined : activeOption}
          onKeyDown={searchable ? undefined : onKeyDown}
          className="min-h-0 shrink overflow-y-auto overscroll-contain outline-none"
          // Filtering must not move the search field, so a searchable list keeps its height.
          style={searchable ? { height: '18rem' } : undefined}
        >
          {filtered.map((option) => (
            <button
              key={option.value}
              ref={current === option ? revealOption : undefined}
              id={`${id}-${options.indexOf(option)}`}
              type="button"
              role="option"
              data-value={option.value}
              data-active={current === option || undefined}
              aria-selected={value === option.value}
              disabled={option.disabled}
              tabIndex={-1}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(option.value)}
              className={cn(
                'flex min-h-8 w-full items-center gap-2 rounded-[var(--radius-inner)] px-2.5 py-1.5 text-left text-[length:var(--type-label-control-size)] disabled:opacity-40 pointer-coarse:min-h-[var(--touch-target)]',
                current === option && 'bg-accent',
                !option.disabled && 'hover:bg-accent',
              )}
            >
              {icons?.[option.value] && (
                <span className="shrink-0" aria-hidden="true">
                  {icons[option.value]}
                </span>
              )}
              <span className="min-w-0 flex-1 break-words">{option.label}</span>
              {value === option.value && <Check className="size-4 shrink-0" />}
            </button>
          ))}
          {!filtered.length && (
            <p role="status" className="p-4 text-center text-sm text-muted-foreground">
              {uiText('No matching options.')}
            </p>
          )}
        </div>
      </Popover.Content>
    </Popover.Root>
  )
}
