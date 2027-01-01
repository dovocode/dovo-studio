import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  linearIssueCreateResultSchema,
  linearIssuesSchema,
  randomUUID,
  linearIssueSources,
  runtimeComputerName,
  type LinearIssue,
  type RuntimeOverview,
  type linearIssueQuerySchema,
} from '@dovo/protocol'
import {
  useLinearIssues,
  useLinearIssueActions,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import { useSelectedWorkspace } from '../workspace-selector'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogTitle,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
} from '@dovo/studio-ui'
import { Check, ChevronRight, Copy, ExternalLink, GitBranch, Plus, Search, X } from 'lucide-react'
import { resolveIssueStatusTone, type IssueStatusTone } from './issue-badges'
import { formatIssueBranchName, sortLinearIssues, type LinearSortMode } from './work-refinements'

export type LinearFilterState = {
  status: string
  assignee: string
  priority: string
  label: string
}

export const DEFAULT_LINEAR_FILTERS: LinearFilterState = {
  status: 'all',
  assignee: 'all',
  priority: 'all',
  label: 'all',
}

export const LINEAR_PRIORITY_OPTIONS = [
  { value: '0', label: 'No priority' },
  { value: '1', label: 'Urgent' },
  { value: '2', label: 'High' },
  { value: '3', label: 'Medium' },
  { value: '4', label: 'Low' },
] as const

export function linearPriorityText(issue: Pick<LinearIssue, 'priority' | 'priorityLabel'>): string {
  if (issue.priorityLabel) return issue.priorityLabel
  const matched = LINEAR_PRIORITY_OPTIONS.find((item) => Number(item.value) === issue.priority)
  return matched ? matched.label : 'No priority'
}

export function filterLinearIssues(
  items: readonly LinearIssue[],
  filters: LinearFilterState,
): LinearIssue[] {
  return items.filter((issue) => {
    if (filters.status !== 'all' && issue.status !== filters.status) return false
    if (filters.assignee !== 'all') {
      const assignee = issue.assignee || '__unassigned__'
      if (assignee !== filters.assignee) return false
    }
    if (filters.priority !== 'all') {
      const priorityKey = String(issue.priority ?? 0)
      if (priorityKey !== filters.priority) return false
    }
    if (filters.label !== 'all') {
      if (!(issue.labels ?? []).includes(filters.label)) return false
    }
    return true
  })
}

export function readLinearFilterState(
  storage: Pick<Storage, 'getItem'> | null | undefined,
  sourceKey: string,
): LinearFilterState {
  if (!storage) return { ...DEFAULT_LINEAR_FILTERS }
  try {
    const raw = storage.getItem(`dovo.linear-issues.filters.v1:${sourceKey}`)
    if (!raw) return { ...DEFAULT_LINEAR_FILTERS }
    const parsed = JSON.parse(raw) as Partial<LinearFilterState>
    return {
      status: typeof parsed.status === 'string' && parsed.status ? parsed.status : 'all',
      assignee: typeof parsed.assignee === 'string' && parsed.assignee ? parsed.assignee : 'all',
      priority: typeof parsed.priority === 'string' && parsed.priority ? parsed.priority : 'all',
      label: typeof parsed.label === 'string' && parsed.label ? parsed.label : 'all',
    }
  } catch {
    return { ...DEFAULT_LINEAR_FILTERS }
  }
}

export function writeLinearFilterState(
  storage: Pick<Storage, 'setItem'> | null | undefined,
  sourceKey: string,
  filters: LinearFilterState,
): void {
  if (!storage) return
  try {
    storage.setItem(`dovo.linear-issues.filters.v1:${sourceKey}`, JSON.stringify(filters))
  } catch {
    // Ignore storage errors in private mode or quota exhaustion.
  }
}

const statusText: Record<IssueStatusTone, string> = {
  done: 'text-status-done',
  progress: 'text-status-info',
  open: 'text-status-success',
  canceled: 'text-ink-tertiary',
  todo: 'text-ink-secondary',
}
/** The computer and source pickers and the search field share one wrapping line. */
const picker = 'h-7.5 w-44 max-w-full shrink-0 text-xs'

export function LinearIssuesDialog({
  sources,
  onClose,
}: {
  sources: RuntimeOverview[]
  onClose: () => void
}) {
  const uiText = useInterfaceText()
  const [id, setId] = useState(sources[0]?.profile.id ?? '')
  const source = sources.find(({ profile }) => profile.id === id)
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent className="flex max-h-[85dvh] w-full max-w-3xl flex-col gap-0 overflow-hidden p-0">
        <DialogTitle className="shrink-0 border-b border-border-hairline px-5 py-3 pr-12 text-sm font-semibold text-ink-primary">
          {uiText('Linear issues')}
        </DialogTitle>
        <div className="flex min-h-0 flex-1 flex-wrap content-start items-center gap-2 overflow-y-auto px-5 py-3">
          {sources.length > 1 && (
            <Select value={id} onValueChange={setId}>
              <SelectTrigger aria-label={uiText('Computer')} className={picker}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {sources.map((entry) => (
                  <SelectItem key={entry.profile.id} value={entry.profile.id}>
                    {runtimeComputerName(entry)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {source ? (
            <LinearSources key={id} source={source} />
          ) : (
            <p className="basis-full py-3 text-xs text-ink-secondary">
              {uiText('Linear is unavailable.')}
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

function LinearSources({ source }: { source: RuntimeOverview }) {
  const uiText = useInterfaceText()
  const options = linearIssueSources(
    source.snapshot?.linearConnections,
    source.snapshot?.workspace.repositories ?? [],
    source.snapshot?.linearKeySource !== 'none',
  )
  const [id, setId] = useState(options[0]?.id ?? '')
  const selected = options.find((item) => item.id === id)
  return (
    <>
      {(options.length > 1 || !selected) && (
        <Select value={selected ? id : ''} onValueChange={setId}>
          <SelectTrigger aria-label={uiText('Linear source')} className={picker}>
            <SelectValue placeholder={uiText('Select a Linear source')} />
          </SelectTrigger>
          <SelectContent>
            {options.map((item) => (
              <SelectItem key={item.id} value={item.id}>
                {uiText(item.name)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      {selected ? (
        <LinearList
          key={id}
          sourceKey={`${source.profile.id}:${id}`}
          source={source}
          selection={selected.input}
        />
      ) : (
        <p className="basis-full py-3 text-xs text-ink-secondary">
          Choose a Linear source above to browse issues.
        </p>
      )}
    </>
  )
}

const selectReadRuntime = (store: WorkspaceContextValue) => store.readRuntime

function LinearList({
  sourceKey,
  source,
  selection,
}: {
  sourceKey: string
  source: RuntimeOverview
  selection: Pick<typeof linearIssueQuerySchema.Type, 'connectionId' | 'repositoryId'>
}) {
  const uiText = useInterfaceText()
  const readRuntime = useSelectedWorkspace(selectReadRuntime)
  const [search, setSearch] = useState('')
  const getStorage = () => {
    try {
      return typeof window !== 'undefined' ? window.localStorage : null
    } catch {
      return null
    }
  }
  const [filters, setFilters] = useState<LinearFilterState>(() =>
    readLinearFilterState(getStorage(), sourceKey),
  )
  const [selected, setSelected] = useState<string>()
  const [copiedId, setCopiedId] = useState('')
  const [copiedBranchId, setCopiedBranchId] = useState('')
  const [sortMode, setSortMode] = useState<LinearSortMode>('updated')
  const [notice, setNotice] = useState('')
  const [creatingOpen, setCreatingOpen] = useState(false)
  const [newTitle, setNewTitle] = useState('')
  const [newDescription, setNewDescription] = useState('')
  const [newPriority, setNewPriority] = useState('0')
  const [creatingBusy, setCreatingBusy] = useState(false)
  const [createError, setCreateError] = useState('')

  useEffect(() => {
    writeLinearFilterState(getStorage(), sourceKey, filters)
  }, [sourceKey, filters])

  const { connectionId, repositoryId } = selection
  const read = useCallback(
    (input: typeof linearIssueQuerySchema.Type) =>
      readRuntime(
        source.profile,
        '/api/scm/linear/issues/read',
        { ...input, connectionId, repositoryId },
        linearIssuesSchema,
      ),
    [readRuntime, source.profile, connectionId, repositoryId],
  )
  const issues = useLinearIssues(read)
  const statusCounts = useMemo(() => {
    const map = new Map<string, number>()
    for (const issue of issues.items) {
      map.set(issue.status, (map.get(issue.status) ?? 0) + 1)
    }
    return [...map.entries()]
  }, [issues.items])
  const assigneeOptions = useMemo(() => {
    const names = new Set<string>()
    let hasUnassigned = false
    for (const issue of issues.items) {
      if (issue.assignee) names.add(issue.assignee)
      else hasUnassigned = true
    }
    return { names: [...names].sort((a, b) => a.localeCompare(b)), hasUnassigned }
  }, [issues.items])
  const labelOptions = useMemo(() => {
    const names = new Set<string>()
    for (const issue of issues.items) {
      for (const label of issue.labels ?? []) names.add(label)
    }
    return [...names].sort((a, b) => a.localeCompare(b))
  }, [issues.items])
  const effectiveFilters: LinearFilterState = useMemo(
    () => ({
      status:
        filters.status === 'all' || statusCounts.some(([name]) => name === filters.status)
          ? filters.status
          : 'all',
      assignee:
        filters.assignee === 'all' ||
        (filters.assignee === '__unassigned__' && assigneeOptions.hasUnassigned) ||
        assigneeOptions.names.includes(filters.assignee)
          ? filters.assignee
          : 'all',
      priority: filters.priority,
      label:
        filters.label === 'all' || labelOptions.includes(filters.label) ? filters.label : 'all',
    }),
    [filters, statusCounts, assigneeOptions, labelOptions],
  )
  const hasActiveFacetFilter =
    effectiveFilters.status !== 'all' ||
    effectiveFilters.assignee !== 'all' ||
    effectiveFilters.priority !== 'all' ||
    effectiveFilters.label !== 'all'

  const visibleIssues = useMemo(
    () => sortLinearIssues(filterLinearIssues(issues.items, effectiveFilters), sortMode),
    [issues.items, effectiveFilters, sortMode],
  )

  const canCreate = source.connected && source.snapshot?.linearIssueCreateSupported === true
  const createIssue = async () => {
    const title = newTitle.trim()
    if (!title || creatingBusy) return
    setCreatingBusy(true)
    setCreateError('')
    try {
      const created = await readRuntime(
        source.profile,
        '/api/scm/linear/issues/create',
        {
          connectionId,
          repositoryId,
          title,
          ...(newDescription.trim() ? { description: newDescription.trim() } : {}),
          priority: Number(newPriority),
        },
        linearIssueCreateResultSchema,
      )
      setNewTitle('')
      setNewDescription('')
      setNewPriority('0')
      setCreatingOpen(false)
      setNotice(`Created ${created.issue.identifier}: ${created.issue.title}`)
      void issues.go(search)
    } catch (cause: unknown) {
      setCreateError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setCreatingBusy(false)
    }
  }

  return (
    <>
      <form
        className="flex min-w-56 flex-1 items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          void issues.go(search)
        }}
      >
        <div className="relative min-w-0 flex-1">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink-tertiary"
          />
          <Input
            className="h-7.5 min-w-0 pl-8 pr-8 text-xs"
            aria-label={uiText('Search Linear issues')}
            placeholder={uiText('Title or issue ID')}
            value={search}
            maxLength={200}
            onChange={(event) => setSearch(event.target.value)}
          />
          {search && (
            <button
              type="button"
              aria-label="Clear Linear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-ink-tertiary hover:bg-control-hover hover:text-ink-primary"
              onClick={() => {
                setSearch('')
                void issues.go('')
              }}
            >
              <X className="size-3.5" />
            </button>
          )}
        </div>
        <Button type="submit" size="sm" variant="outline" className="h-7.5 px-2.5 text-xs">
          {uiText('Search')}
        </Button>
        {canCreate && (
          <Button
            type="button"
            size="sm"
            variant={creatingOpen ? 'default' : 'outline'}
            aria-expanded={creatingOpen}
            className="h-7.5 gap-1 px-2.5 text-xs"
            onClick={() => {
              setCreateError('')
              setCreatingOpen((value) => !value)
            }}
          >
            <Plus aria-hidden="true" className="size-3.5" />
            New issue
          </Button>
        )}
      </form>
      {canCreate && creatingOpen && (
        <form
          className="basis-full space-y-2.5 rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3 p-3 text-xs"
          onSubmit={(event) => {
            event.preventDefault()
            void createIssue()
          }}
        >
          <div className="flex flex-wrap items-center gap-2">
            <Input
              aria-label="New Linear issue title"
              placeholder="Issue title"
              className="h-8 min-w-52 flex-1 text-xs"
              maxLength={255}
              required
              disabled={creatingBusy}
              value={newTitle}
              onChange={(event) => setNewTitle(event.target.value)}
            />
            <Select value={newPriority} disabled={creatingBusy} onValueChange={setNewPriority}>
              <SelectTrigger aria-label="New issue priority" className="h-8 w-36 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {LINEAR_PRIORITY_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Textarea
            aria-label="New Linear issue description"
            placeholder="Description (optional)…"
            className="min-h-16 text-xs"
            rows={2}
            maxLength={16000}
            disabled={creatingBusy}
            value={newDescription}
            onChange={(event) => setNewDescription(event.target.value)}
          />
          {createError && (
            <p role="alert" className="text-xs text-status-error">
              {createError}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={creatingBusy}
              onClick={() => setCreatingOpen(false)}
            >
              {uiText('Cancel')}
            </Button>
            <Button type="submit" size="sm" disabled={creatingBusy || !newTitle.trim()}>
              {creatingBusy ? 'Creating…' : 'Create issue'}
            </Button>
          </div>
        </form>
      )}
      {statusCounts.length > 1 && (
        <div
          role="group"
          aria-label="Filter loaded Linear issues by status"
          className="flex basis-full flex-wrap items-center gap-0.5"
        >
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="studio-list-quick-filter h-7 px-2.5"
            aria-pressed={effectiveFilters.status === 'all'}
            onClick={() => setFilters((current) => ({ ...current, status: 'all' }))}
          >
            {uiText('All')}
            <span className="studio-list-filter-count">{issues.items.length}</span>
          </Button>
          {statusCounts.map(([status, count]) => (
            <Button
              key={status}
              type="button"
              size="sm"
              variant="ghost"
              className="studio-list-quick-filter h-7 px-2.5"
              aria-pressed={effectiveFilters.status === status}
              onClick={() =>
                setFilters((current) => ({
                  ...current,
                  status: current.status === status ? 'all' : status,
                }))
              }
            >
              {status}
              <span className="studio-list-filter-count">{count}</span>
            </Button>
          ))}
        </div>
      )}
      {issues.items.length > 0 && (
        <div
          role="group"
          aria-label="Filter loaded Linear issues by assignee, priority, or label"
          className="flex basis-full flex-wrap items-center gap-2 text-xs"
        >
          <Select
            value={effectiveFilters.assignee}
            onValueChange={(value) => setFilters((current) => ({ ...current, assignee: value }))}
          >
            <SelectTrigger aria-label="Filter by assignee" className="h-7 w-40 text-xs">
              <SelectValue placeholder="Assignee" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All assignees</SelectItem>
              {assigneeOptions.hasUnassigned && (
                <SelectItem value="__unassigned__">Unassigned</SelectItem>
              )}
              {assigneeOptions.names.map((name) => (
                <SelectItem key={name} value={name}>
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select
            value={effectiveFilters.priority}
            onValueChange={(value) => setFilters((current) => ({ ...current, priority: value }))}
          >
            <SelectTrigger aria-label="Filter by priority" className="h-7 w-36 text-xs">
              <SelectValue placeholder="Priority" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All priorities</SelectItem>
              {LINEAR_PRIORITY_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {labelOptions.length > 0 && (
            <Select
              value={effectiveFilters.label}
              onValueChange={(value) => setFilters((current) => ({ ...current, label: value }))}
            >
              <SelectTrigger aria-label="Filter by label" className="h-7 w-40 text-xs">
                <SelectValue placeholder="Label" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All labels</SelectItem>
                {labelOptions.map((label) => (
                  <SelectItem key={label} value={label}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <Select
            value={sortMode}
            onValueChange={(value) => {
              if (value === 'updated' || value === 'priority' || value === 'identifier') {
                setSortMode(value)
              }
            }}
          >
            <SelectTrigger aria-label="Sort Linear issues" className="h-7 w-36 text-xs">
              <SelectValue placeholder="Sort" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="updated">Sort: Updated</SelectItem>
              <SelectItem value="priority">Sort: Priority</SelectItem>
              <SelectItem value="identifier">Sort: Identifier</SelectItem>
            </SelectContent>
          </Select>
          {hasActiveFacetFilter && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs"
              onClick={() => setFilters({ ...DEFAULT_LINEAR_FILTERS })}
            >
              {uiText('Clear filters')}
            </Button>
          )}
        </div>
      )}
      {issues.error && (
        <p
          role="alert"
          className="basis-full border-l-2 border-l-status-error py-1 pl-3 text-xs text-status-error"
        >
          {issues.error}
        </p>
      )}
      {issues.busy && (
        <p role="status" className="basis-full py-2 text-xs text-ink-secondary">
          {uiText('Loading issues…')}
        </p>
      )}
      {!issues.busy && !issues.error && !issues.items.length && (
        <p className="basis-full py-3 text-xs text-ink-secondary">
          <span className="font-medium text-ink-primary">{uiText('No issues found.')}</span> Try
          another title or issue identifier, or switch Linear sources.
        </p>
      )}
      {!issues.busy && !issues.error && issues.items.length > 0 && !visibleIssues.length && (
        <div className="flex basis-full items-center justify-between gap-2 rounded-[var(--radius-control)] border border-border-hairline bg-surface-l3 px-3 py-2 text-xs text-ink-secondary">
          <span>No loaded issues match the current filters.</span>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => setFilters({ ...DEFAULT_LINEAR_FILTERS })}
          >
            {uiText('Clear filters')}
          </Button>
        </div>
      )}
      {!!visibleIssues.length && (
        <div className="min-w-0 basis-full divide-y divide-border-hairline border-y border-border-hairline">
          {visibleIssues.map((issue) => {
            const tone = resolveIssueStatusTone(issue.status)
            return (
              <details
                key={issue.id}
                className="group min-w-0"
                onToggle={(event) => {
                  const open = event.currentTarget.open
                  setSelected((current) =>
                    open ? issue.id : current === issue.id ? undefined : current,
                  )
                }}
              >
                <summary className="flex cursor-pointer list-none flex-wrap items-baseline gap-x-2.5 gap-y-1 py-2 text-left text-xs [&::-webkit-details-marker]:hidden">
                  <ChevronRight
                    aria-hidden="true"
                    className="size-3.5 shrink-0 self-center text-ink-tertiary transition-transform group-open:rotate-90"
                  />
                  <span className={`shrink-0 font-mono ${statusText[tone]}`}>
                    {issue.identifier} · {issue.status}
                  </span>
                  <span className="min-w-0 flex-1 break-words text-sm font-medium text-ink-primary">
                    {issue.title}
                  </span>
                  <span className="flex shrink-0 flex-wrap items-center gap-1">
                    {issue.priority !== undefined && issue.priority > 0 && (
                      <Badge variant="outline" className="h-5 px-1.5 text-micro font-normal">
                        {linearPriorityText(issue)}
                      </Badge>
                    )}
                    {issue.assignee && (
                      <Badge variant="secondary" className="h-5 px-1.5 text-micro font-normal">
                        {issue.assignee}
                      </Badge>
                    )}
                    {(issue.labels ?? []).slice(0, 3).map((label) => (
                      <Badge
                        key={label}
                        variant="outline"
                        className="h-5 px-1.5 text-micro font-normal text-ink-secondary"
                      >
                        {label}
                      </Badge>
                    ))}
                  </span>
                </summary>
                <div className="space-y-3 pb-3 pl-6">
                  <p
                    className={`whitespace-pre-wrap break-words text-sm leading-relaxed ${issue.description ? 'text-ink-primary' : 'text-ink-tertiary'}`}
                  >
                    {issue.description || 'No description provided.'}
                  </p>
                  {source.snapshot?.linearIssueActionsSupported && selected === issue.id && (
                    <LinearIssueEditor
                      key={issue.id}
                      source={source}
                      selection={selection}
                      issueId={issue.id}
                      onStatus={(status) => issues.updateStatus(issue.id, status)}
                    />
                  )}
                  <div className="-ml-2 flex flex-wrap items-center gap-1">
                    <a
                      href={issue.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex h-7 items-center gap-1.5 rounded-[var(--radius-control)] px-2 text-xs font-medium text-ink-secondary transition-colors hover:bg-control-hover hover:text-ink-primary"
                    >
                      <ExternalLink aria-hidden="true" className="size-3.5" />
                      {uiText('Open in Linear')}
                    </a>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 gap-1.5 px-2 text-xs text-ink-secondary hover:text-ink-primary"
                      onClick={() =>
                        void copyTextToClipboard(
                          `${issue.identifier} ${issue.title}\n${issue.url}\n\n${issue.description}`,
                        ).then(
                          () => {
                            setCopiedId(issue.id)
                            setNotice(uiText('Issue copied.'))
                          },
                          () => setNotice(uiText('Could not copy issue.')),
                        )
                      }
                    >
                      {copiedId === issue.id ? (
                        <Check aria-hidden="true" className="size-3.5 text-status-success" />
                      ) : (
                        <Copy aria-hidden="true" className="size-3.5" />
                      )}
                      {uiText('Copy issue')}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 gap-1.5 px-2 text-xs text-ink-secondary hover:text-ink-primary"
                      onClick={() => {
                        const branch = formatIssueBranchName(issue.identifier, issue.title, '')
                        void copyTextToClipboard(branch).then(
                          () => {
                            setCopiedBranchId(issue.id)
                            setNotice(`Copied branch ${branch}`)
                            setTimeout(
                              () =>
                                setCopiedBranchId((current) =>
                                  current === issue.id ? '' : current,
                                ),
                              1500,
                            )
                          },
                          () => setNotice('Could not copy branch name.'),
                        )
                      }}
                    >
                      {copiedBranchId === issue.id ? (
                        <Check aria-hidden="true" className="size-3.5 text-status-success" />
                      ) : (
                        <GitBranch aria-hidden="true" className="size-3.5" />
                      )}
                      Copy branch
                    </Button>
                  </div>
                </div>
              </details>
            )
          })}
        </div>
      )}
      {issues.next && (
        <div className="basis-full">
          <Button
            variant="outline"
            size="sm"
            className="h-7 px-2.5 text-xs"
            disabled={issues.busy}
            onClick={() => void issues.more()}
          >
            {uiText('Load more')}
          </Button>
        </div>
      )}
      {notice && (
        <p role="status" className="basis-full text-xs text-ink-secondary">
          {notice}
        </p>
      )}
    </>
  )
}

function LinearIssueEditor({
  source,
  selection,
  issueId,
  onStatus,
}: {
  source: RuntimeOverview
  selection: Pick<typeof linearIssueQuerySchema.Type, 'connectionId' | 'repositoryId'>
  issueId: string
  onStatus: (status: string) => void
}) {
  const uiText = useInterfaceText()
  const readRuntime = useSelectedWorkspace(selectReadRuntime)
  const actions = useLinearIssueActions(
    readRuntime,
    source.profile,
    issueId,
    selection,
    randomUUID,
    onStatus,
  )
  const disabled = actions.busy || !source.connected
  return (
    <div className="grid gap-3">
      {actions.error && (
        <p
          role="alert"
          className="border-l-2 border-l-status-error py-1 pl-3 text-xs text-status-error"
        >
          {actions.error}
        </p>
      )}
      {actions.issue ? (
        <>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-ink-tertiary">{uiText('Status')}</span>
            <Select value={actions.stateId} disabled={disabled} onValueChange={actions.setStateId}>
              <SelectTrigger aria-label={uiText('Status')} className={picker}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {actions.issue.states.map(({ id, name }) => (
                  <SelectItem key={id} value={id}>
                    {name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7.5 px-2.5 text-xs"
              disabled={disabled || actions.stateId === actions.issue.state.id}
              onClick={() => void actions.saveStatus()}
            >
              {uiText('Save status')}
            </Button>
          </div>
          {actions.issue.comments.length > 0 && (
            <div className="text-xs">
              <p className="text-ink-tertiary">
                Comments · <span className="tabular-nums">{actions.issue.comments.length}</span>
              </p>
              <div className="divide-y divide-border-hairline">
                {actions.issue.comments.map((comment) => (
                  <div key={comment.id} className="min-w-0 py-2">
                    <strong className="font-medium text-ink-primary">{comment.author}</strong>
                    <p className="mt-0.5 whitespace-pre-wrap break-words text-sm leading-relaxed text-ink-primary">
                      {comment.body}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}
          <div className="space-y-2">
            <label className="grid gap-1 text-xs text-ink-tertiary">
              {uiText('Comment')}
              <Textarea
                className="min-h-16 min-w-0 text-sm text-ink-primary"
                rows={2}
                maxLength={12000}
                placeholder="Add a comment to this Linear issue…"
                value={actions.comment}
                readOnly={actions.busy}
                onChange={(event) => actions.setComment(event.target.value)}
              />
            </label>
            <div className="flex justify-end">
              <Button
                type="button"
                size="sm"
                className="h-7 px-2.5 text-xs"
                disabled={disabled || !actions.comment.trim()}
                onClick={() => void actions.postComment()}
              >
                {uiText('Post comment')}
              </Button>
            </div>
          </div>
        </>
      ) : (
        actions.busy && (
          <p role="status" className="text-xs text-ink-secondary">
            {uiText('Loading issues…')}
          </p>
        )
      )}
    </div>
  )
}
