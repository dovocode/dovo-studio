import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useState, type ReactNode } from 'react'
import { JiraBrowseControls } from './jira-browse-controls'
import { SlidersHorizontal, X, List, Columns3, Search } from 'lucide-react'
import { hasJiraIssueFilters, type ForgeIssue, type JiraIssueFilters } from '@dovo/protocol'
import { Button, Input, Popover, ChoicePicker, cn } from '@dovo/studio-ui'
import type { WorkSource } from './work-sources'
import { matchesWorkSource } from './work-source-identity'

export function JiraToolbar({
  compact = false,
  state,
  onState,
  filters,
  onFilters,
  view,
  onView,
  issues,
  sources,
  source,
  onSource,
  linked,
  onLinked,
  sort,
  onSort,
  onClear,
  trailing,
}: {
  compact?: boolean
  state: string
  onState: (state: string) => void
  filters: JiraIssueFilters
  onFilters: (filters: JiraIssueFilters) => void
  view: 'list' | 'board'
  onView: (view: 'list' | 'board') => void
  issues: ForgeIssue[]
  sources: WorkSource[]
  source: string
  onSource: (source: string) => void
  linked: string
  onLinked: (value: string) => void
  sort: string
  onSort: (value: string) => void
  onClear: () => void
  trailing?: ReactNode
}) {
  const uiText = useInterfaceText()

  const [search, setSearch] = useState('')
  const [open, setOpen] = useState(false)
  const browseSource = sources.find((entry) => entry.key === source)
  const presets = [
    { name: 'Open', state: 'open', assignee: 'all' },
    { name: 'My issues', state: 'open', assignee: 'mine' },
    { name: 'Unassigned', state: 'open', assignee: 'unassigned' },
    { name: uiText('Done'), state: 'closed', assignee: 'all' },
  ] as const
  const choices = [
    {
      key: 'priority',
      name: 'Priority',
      values: issues.flatMap((issue) => (issue.priority ? [issue.priority] : [])),
    },
    { key: 'type', name: 'Issue type', values: issues.map((issue) => issue.type) },
    { key: 'label', name: 'Label', values: issues.flatMap((issue) => issue.labels) },
    { key: 'team', name: 'Team', values: [] as string[] },
    { key: 'component', name: 'Component', values: [] as string[] },
    { key: 'release', name: 'Release', values: [] as string[] },
  ] as const
  const chip = (label: string, clear: () => void) => (
    <Button
      key={label}
      type="button"
      size="sm"
      variant="ghost"
      className="h-7 gap-1 rounded-full border border-border-default bg-surface-l3 px-2.5 text-xs font-medium text-ink-primary hover:border-border-focus/40 hover:bg-control-hover"
      aria-label={`Remove ${label} filter`}
      onClick={clear}
    >
      <span className="max-w-44 truncate">{label}</span>
      <X className="size-3 shrink-0 text-ink-tertiary" />
    </Button>
  )
  const activeFilters =
    Number(!!source) +
    Number(linked !== 'all') +
    Number(sort !== 'updated') +
    Object.entries(filters).filter(([, value]) => value !== undefined && value !== 'all').length +
    Number(!['open', 'closed'].includes(state))
  const hasActiveFilters =
    !!source ||
    linked !== 'all' ||
    state !== 'open' ||
    hasJiraIssueFilters(filters) ||
    sort !== 'updated'
  return (
    <fieldset
      disabled={!sources.length}
      className={cn('m-0 min-w-0 border-0 p-0', compact ? 'space-y-2' : 'space-y-2.5')}
    >
      <div
        className={cn('flex flex-wrap items-center justify-between', compact ? 'gap-1.5' : 'gap-2')}
      >
        <div
          className="flex min-w-0 flex-wrap items-center gap-1"
          role="group"
          aria-label="Jira quick views"
        >
          {presets.map((preset) => (
            <Button
              key={preset.name}
              type="button"
              size="sm"
              variant="ghost"
              className={cn(
                'studio-list-quick-filter h-7 shrink-0',
                compact ? 'px-2 text-[11px]' : 'px-2.5',
              )}
              aria-pressed={
                state === preset.state &&
                (filters.assignee ?? 'all') === preset.assignee &&
                !filters.statusCategory
              }
              onClick={() => {
                onState(preset.state)
                onFilters({ ...filters, assignee: preset.assignee, statusCategory: undefined })
              }}
            >
              {preset.name}
            </Button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {!compact && trailing}
          <div className="flex shrink-0 items-center gap-1.5">
            {!compact && (
              <div
                className="inline-flex items-center gap-0.5 rounded-[var(--radius-control)] border border-border-hairline bg-surface-l2/80 p-0.5"
                role="group"
                aria-label="Jira layout"
              >
                {(['list', 'board'] as const).map((layout) => {
                  const active = view === layout
                  return (
                    <Button
                      key={layout}
                      type="button"
                      size="sm"
                      variant="ghost"
                      className={cn(
                        'h-7 gap-1.5 rounded-[calc(var(--radius-control)-2px)] px-2.5 text-xs font-medium transition-colors',
                        active
                          ? 'bg-surface-l3 text-ink-primary shadow-xs hover:bg-surface-l3'
                          : 'text-ink-secondary hover:bg-control-hover hover:text-ink-primary',
                      )}
                      aria-pressed={active}
                      onClick={() => onView(layout)}
                    >
                      {layout === 'list' ? (
                        <List className="size-3.5" />
                      ) : (
                        <Columns3 className="size-3.5" />
                      )}
                      {layout === 'list' ? 'List' : 'Board'}
                    </Button>
                  )
                })}
              </div>
            )}
            <Popover.Root open={open && !!sources.length} onOpenChange={setOpen}>
              <Popover.Trigger asChild>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="studio-list-filter-trigger h-8 shrink-0 rounded-[var(--radius-control)] border border-border-default bg-control-bg/50 px-3 text-xs font-medium text-ink-secondary hover:bg-control-hover hover:text-ink-primary data-[active=true]:border-border-focus/40 data-[active=true]:bg-surface-selection data-[active=true]:text-ink-primary"
                  aria-label="Filters"
                  data-active={activeFilters > 0 || undefined}
                >
                  <SlidersHorizontal className="size-3.5" />
                  <span>Filters</span>
                  {!!activeFilters && (
                    <span className="studio-list-filter-count">{activeFilters}</span>
                  )}
                </Button>
              </Popover.Trigger>
              <Popover.Portal>
                <Popover.Content
                  aria-label="Jira filters"
                  sideOffset={8}
                  collisionPadding={12}
                  align="start"
                  className="z-50 max-h-[75vh] w-[22rem] max-w-[calc(100vw-24px)] space-y-3.5 overflow-y-auto rounded-[var(--radius-card)] border border-border-hairline bg-surface-l4 p-4 text-ink-primary shadow-xl"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold tracking-tight text-ink-primary">
                      Narrow your issues
                    </h3>
                    {activeFilters > 0 && (
                      <span className="rounded-full bg-surface-selection px-2 py-0.5 text-[11px] font-medium tabular-nums text-ink-primary">
                        {activeFilters} active
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1" role="group" aria-label="Status category">
                    {(
                      [
                        ['all', 'All statuses', ''],
                        ['todo', 'To do', 'bg-ink-secondary'],
                        ['in-progress', 'In progress', 'bg-status-info'],
                        ['done', 'Done', 'bg-status-done'],
                      ] as const
                    ).map(([value, label, dotClass]) => (
                      <Button
                        type="button"
                        key={value}
                        size="sm"
                        variant="ghost"
                        className="studio-list-quick-filter h-7 px-2.5"
                        aria-pressed={
                          (filters.statusCategory ?? 'all') === value && state === 'all'
                        }
                        onClick={() => {
                          onState('all')
                          onFilters({
                            ...filters,
                            statusCategory: value === 'all' ? undefined : value,
                          })
                        }}
                      >
                        {dotClass && (
                          <span
                            aria-hidden="true"
                            className={cn('size-1.5 shrink-0 rounded-full', dotClass)}
                          />
                        )}
                        {label}
                      </Button>
                    ))}
                  </div>
                  <div className="border-t border-border-hairline pt-3">
                    <ChoicePicker
                      aria-label="Jira source"
                      className="h-8 bg-surface-l2 text-xs"
                      value={source}
                      onValueChange={onSource}
                    >
                      <option value="">All sources</option>
                      {sources.map((entry) => (
                        <option key={entry.key} value={entry.key}>
                          {entry.name} · {entry.runtimeName}
                        </option>
                      ))}
                    </ChoicePicker>
                  </div>
                  <JiraBrowseControls
                    source={browseSource}
                    filters={filters}
                    onFilters={onFilters}
                    enabled={open}
                  />
                  <div className="space-y-2 border-t border-border-hairline pt-3">
                    <div className="relative">
                      <Search
                        aria-hidden="true"
                        className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink-tertiary"
                      />
                      <Input
                        maxLength={100}
                        className="h-8 bg-surface-l2 pl-8 text-xs"
                        aria-label="Find filter values"
                        placeholder="Find or enter a filter value…"
                        value={search}
                        onChange={(event) => setSearch(event.target.value)}
                      />
                    </div>
                    <p className="text-[11px] leading-relaxed text-ink-tertiary">
                      Suggestions come from loaded issues. Applied filters search Jira. My issues
                      uses the signed-in account on each source’s computer. Team uses the standard
                      Team field; enter the team ID from its Jira team URL.
                    </p>
                  </div>
                  <section aria-label="Workflow status" className="space-y-1.5">
                    <h4 className="text-[11px] font-semibold uppercase tracking-wider text-ink-tertiary">
                      Workflow status
                    </h4>
                    <div className="flex flex-wrap gap-1">
                      {[
                        ...new Set([
                          ...issues.map((issue) => issue.state),
                          ...(!['open', 'all', 'closed'].includes(state) ? [state] : []),
                        ]),
                      ]
                        .sort()
                        .filter((value) => value.toLowerCase().includes(search.toLowerCase()))
                        .slice(0, 12)
                        .map((value) => (
                          <Button
                            type="button"
                            key={value}
                            size="sm"
                            variant="ghost"
                            className="studio-list-quick-filter h-7 px-2.5"
                            aria-pressed={state === value}
                            onClick={() => {
                              onState(value)
                              onFilters({ ...filters, statusCategory: undefined })
                            }}
                          >
                            {value}
                          </Button>
                        ))}
                      {search.trim() && !issues.some((issue) => issue.state === search.trim()) && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 text-xs"
                          onClick={() => {
                            onState(search.trim())
                            onFilters({ ...filters, statusCategory: undefined })
                          }}
                        >
                          Use “{search.trim()}”
                        </Button>
                      )}
                    </div>
                  </section>
                  {choices.map((group) => {
                    const options = [
                      ...new Set([
                        ...group.values,
                        ...(filters[group.key] ? [filters[group.key]!] : []),
                      ]),
                    ]
                      .filter(Boolean)
                      .sort()
                      .filter((value) => value.toLowerCase().includes(search.toLowerCase()))
                      .slice(0, 12)
                    const showCustom = !!search.trim() && !group.values.includes(search.trim())
                    return (
                      <section key={group.key} aria-label={group.name} className="space-y-1.5">
                        <h4 className="text-[11px] font-semibold uppercase tracking-wider text-ink-tertiary">
                          {group.name}
                        </h4>
                        <div className="flex flex-wrap gap-1">
                          {options.map((value) => (
                            <Button
                              key={value}
                              type="button"
                              size="sm"
                              className={cn(
                                'studio-list-quick-filter h-7 px-2.5',
                                'max-w-full whitespace-normal break-words text-left',
                              )}
                              variant="ghost"
                              aria-pressed={filters[group.key] === value}
                              onClick={() =>
                                onFilters({
                                  ...filters,
                                  [group.key]: filters[group.key] === value ? undefined : value,
                                })
                              }
                            >
                              {value}
                            </Button>
                          ))}
                          {showCustom && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-7 text-xs"
                              onClick={() => onFilters({ ...filters, [group.key]: search.trim() })}
                            >
                              Use “{search.trim()}”
                            </Button>
                          )}
                          {!options.length && !showCustom && (
                            <span className="text-[11px] text-ink-tertiary">
                              Type above to enter a {group.name.toLowerCase()}.
                            </span>
                          )}
                        </div>
                      </section>
                    )
                  })}
                  <div className="space-y-3 border-t border-border-hairline pt-3">
                    <div className="space-y-1.5">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-tertiary">
                        Project links
                      </p>
                      <ChoicePicker
                        aria-label="Project links"
                        className="h-8 bg-surface-l2 text-xs"
                        value={linked}
                        onValueChange={onLinked}
                      >
                        <option value="all">All project links</option>
                        <option value="unlinked">Not linked to a project</option>
                        <option value="linked">Linked to a project</option>
                      </ChoicePicker>
                      <p className="text-[11px] text-ink-tertiary">
                        Project links filter loaded results in Dovo.
                      </p>
                    </div>
                    <div className="space-y-1.5">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-tertiary">
                        Sort order
                      </p>
                      <ChoicePicker
                        aria-label="Sort results"
                        className="h-8 bg-surface-l2 text-xs"
                        value={sort}
                        onValueChange={onSort}
                      >
                        <option value="updated">
                          Default · {view === 'board' ? 'Jira rank' : 'recently updated'}
                        </option>
                        <option value="rank">Jira rank · per source</option>
                        <option value="recent">Recently updated · per source</option>
                        <option value="project">Source</option>
                        <option value="title">Title · within each source</option>
                      </ChoicePicker>
                    </div>
                  </div>
                </Popover.Content>
              </Popover.Portal>
            </Popover.Root>
          </div>
        </div>
      </div>
      {!!filters.board && !filters.sprint && (
        <p
          role="status"
          className="rounded-[var(--radius-control)] border border-border-hairline bg-surface-l2/70 px-3 py-2 text-xs text-ink-secondary"
        >
          Showing project issues. Choose a sprint to filter by the selected board. Saved board
          columns and filters are available in Jira.
        </p>
      )}
      {hasActiveFilters && (
        <div
          role="group"
          className="flex flex-wrap items-center gap-1.5"
          aria-label="Active Jira filters"
        >
          {filters.assignee &&
            filters.assignee !== 'all' &&
            chip(filters.assignee === 'mine' ? 'Assigned to me' : 'Unassigned', () =>
              onFilters({ ...filters, assignee: undefined }),
            )}
          {source &&
            chip(sources.find((entry) => matchesWorkSource(entry, source))?.name ?? 'Source', () =>
              onSource(''),
            )}
          {!['open', 'all', 'closed'].includes(state) &&
            chip(`Status: ${state}`, () => onState('open'))}
          {state === 'all' &&
            !filters.statusCategory &&
            chip('All statuses', () => onState('open'))}
          {filters.statusCategory &&
            chip(
              filters.statusCategory === 'todo'
                ? 'To do'
                : filters.statusCategory === 'done'
                  ? 'Done'
                  : 'In progress',
              () => onFilters({ ...filters, statusCategory: undefined }),
            )}
          {filters.board &&
            chip(`Board: ${filters.board}`, () =>
              onFilters({ ...filters, board: undefined, sprint: undefined }),
            )}
          {filters.sprint &&
            chip(`Sprint: ${filters.sprint}`, () => onFilters({ ...filters, sprint: undefined }))}
          {choices.map((group) =>
            filters[group.key]
              ? chip(`${group.name}: ${filters[group.key]}`, () =>
                  onFilters({ ...filters, [group.key]: undefined }),
                )
              : null,
          )}
          {linked !== 'all' &&
            chip(linked === 'linked' ? 'Linked project' : 'No linked project', () =>
              onLinked('all'),
            )}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 px-2 text-xs text-ink-secondary hover:text-ink-primary"
            onClick={onClear}
          >
            Clear filters
          </Button>
        </div>
      )}
    </fieldset>
  )
}
