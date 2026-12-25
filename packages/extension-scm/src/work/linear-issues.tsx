import { useCallback, useMemo, useState } from 'react'
import {
  linearIssuesSchema,
  randomUUID,
  linearIssueSources,
  runtimeComputerName,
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
import {
  Check,
  ChevronRight,
  Copy,
  ExternalLink,
  ListTodo,
  MessageSquare,
  Search,
  X,
} from 'lucide-react'
import { issueStatusPillClass, resolveIssueStatusTone } from './issue-badges'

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
      <DialogContent className="flex max-h-[85vh] w-full max-w-3xl flex-col gap-0 overflow-hidden p-0">
        <div className="shrink-0 border-b border-border-hairline px-5 py-4 pr-12">
          <div className="flex items-center gap-2.5">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-[var(--radius-control)] border border-border-hairline bg-surface-l2 text-ink-primary">
              <ListTodo aria-hidden="true" className="size-4" />
            </span>
            <div className="min-w-0">
              <DialogTitle className="text-base font-semibold tracking-tight text-ink-primary">
                {uiText('Linear issues')}
              </DialogTitle>
              <p className="text-xs text-ink-secondary">
                Search issues, update status, and comment directly in Linear.
              </p>
            </div>
          </div>
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {sources.length > 1 && (
            <div className="grid gap-1.5 rounded-[var(--radius-control)] border border-border-hairline bg-surface-l2/60 p-3 text-xs">
              <span className="text-micro font-semibold uppercase tracking-wider text-ink-tertiary">
                {uiText('Computer')}
              </span>
              <Select value={id} onValueChange={setId}>
                <SelectTrigger
                  aria-label={uiText('Computer')}
                  className="h-8 bg-surface-l3 text-xs"
                >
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
            </div>
          )}
          {source ? (
            <LinearSources key={id} source={source} />
          ) : (
            <div className="rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3 px-5 py-8 text-center text-sm text-ink-secondary">
              <p>{uiText('Linear is unavailable.')}</p>
            </div>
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
    <div className="space-y-4">
      {(options.length > 1 || !selected) && (
        <div className="grid gap-1.5 rounded-[var(--radius-control)] border border-border-hairline bg-surface-l2/60 p-3 text-xs">
          <span className="text-micro font-semibold uppercase tracking-wider text-ink-tertiary">
            {uiText('Linear source')}
          </span>
          <Select value={selected ? id : ''} onValueChange={setId}>
            <SelectTrigger
              aria-label={uiText('Linear source')}
              className="h-8 bg-surface-l3 text-xs"
            >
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
        </div>
      )}
      {selected ? (
        <LinearList key={id} source={source} selection={selected.input} />
      ) : (
        <div className="rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3 px-5 py-8 text-center text-xs text-ink-secondary">
          Choose a Linear source above to browse issues.
        </div>
      )}
    </div>
  )
}

const selectReadRuntime = (store: WorkspaceContextValue) => store.readRuntime

function LinearList({
  source,
  selection,
}: {
  source: RuntimeOverview
  selection: Pick<typeof linearIssueQuerySchema.Type, 'connectionId' | 'repositoryId'>
}) {
  const uiText = useInterfaceText()
  const readRuntime = useSelectedWorkspace(selectReadRuntime)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [selected, setSelected] = useState<string>()
  const [copiedId, setCopiedId] = useState('')
  const [notice, setNotice] = useState('')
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
  const activeStatusFilter =
    statusFilter === 'all' || statusCounts.some(([name]) => name === statusFilter)
      ? statusFilter
      : 'all'
  const visibleIssues = useMemo(
    () =>
      activeStatusFilter === 'all'
        ? issues.items
        : issues.items.filter((issue) => issue.status === activeStatusFilter),
    [issues.items, activeStatusFilter],
  )
  return (
    <div className="grid min-w-0 gap-3.5">
      <form
        className="flex items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          void issues.go(search)
        }}
      >
        <div className="relative min-w-0 flex-1">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-ink-tertiary"
          />
          <Input
            className="h-9 min-w-0 bg-surface-l2 pl-9 pr-8 text-sm"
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
        <Button type="submit" size="sm" className="h-9 px-3.5">
          {uiText('Search')}
        </Button>
      </form>
      {statusCounts.length > 1 && (
        <div
          role="group"
          aria-label="Filter loaded Linear issues by status"
          className="flex flex-wrap items-center gap-1"
        >
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="studio-list-quick-filter h-7 px-2.5"
            aria-pressed={activeStatusFilter === 'all'}
            onClick={() => setStatusFilter('all')}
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
              aria-pressed={activeStatusFilter === status}
              onClick={() => setStatusFilter((current) => (current === status ? 'all' : status))}
            >
              {status}
              <span className="studio-list-filter-count">{count}</span>
            </Button>
          ))}
        </div>
      )}
      {issues.error && (
        <p
          role="alert"
          className="rounded-[var(--radius-control)] border border-status-error/30 bg-status-error/10 px-3 py-2 text-xs text-status-error"
        >
          {issues.error}
        </p>
      )}
      {issues.busy && (
        <p role="status" className="text-xs text-ink-secondary">
          {uiText('Loading issues…')}
        </p>
      )}
      {!issues.busy && !issues.error && !issues.items.length && (
        <div className="flex flex-col items-center gap-2 rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3 px-5 py-10 text-center">
          <ListTodo aria-hidden="true" className="size-6 text-ink-tertiary" />
          <p className="text-sm font-medium text-ink-primary">{uiText('No issues found.')}</p>
          <p className="text-xs text-ink-secondary">
            Try another title or issue identifier, or switch Linear sources.
          </p>
        </div>
      )}
      {!!visibleIssues.length && (
        <div className="space-y-2">
          {visibleIssues.map((issue) => {
            const tone = resolveIssueStatusTone(issue.status)
            return (
              <details
                key={issue.id}
                className="group overflow-hidden rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3 transition-colors open:border-border-default"
                onToggle={(event) => {
                  const open = event.currentTarget.open
                  setSelected((current) =>
                    open ? issue.id : current === issue.id ? undefined : current,
                  )
                }}
              >
                <summary className="flex cursor-pointer list-none items-center gap-2.5 px-4 py-3 text-left transition-colors hover:bg-control-hover/60 [&::-webkit-details-marker]:hidden">
                  <ChevronRight
                    aria-hidden="true"
                    className="size-3.5 shrink-0 text-ink-tertiary transition-transform group-open:rotate-90"
                  />
                  <span
                    className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 font-mono text-micro font-medium leading-none ${issueStatusPillClass(tone)}`}
                  >
                    {issue.identifier} · {issue.status}
                  </span>
                  <span className="min-w-0 flex-1 break-words text-sm font-medium text-ink-primary">
                    {issue.title}
                  </span>
                </summary>
                <div className="space-y-4 border-t border-border-hairline bg-surface-l2/35 px-4 py-4">
                  <div className="rounded-[var(--radius-control)] border border-border-hairline bg-surface-l3 px-3.5 py-3 text-sm leading-relaxed">
                    {issue.description ? (
                      <p className="whitespace-pre-wrap break-words text-ink-primary">
                        {issue.description}
                      </p>
                    ) : (
                      <p className="text-xs italic text-ink-tertiary">No description provided.</p>
                    )}
                  </div>
                  {source.snapshot?.linearIssueActionsSupported && selected === issue.id && (
                    <LinearIssueEditor
                      key={issue.id}
                      source={source}
                      selection={selection}
                      issueId={issue.id}
                      onStatus={(status) => issues.updateStatus(issue.id, status)}
                    />
                  )}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-hairline pt-3">
                    <a
                      href={issue.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-[var(--radius-control)] border border-border-default bg-surface-l3 px-3 py-1.5 text-xs font-medium text-ink-primary transition-colors hover:bg-control-hover"
                    >
                      <ExternalLink aria-hidden="true" className="size-3.5 text-ink-secondary" />
                      {uiText('Open in Linear')}
                    </a>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 gap-1.5 text-xs"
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
                  </div>
                </div>
              </details>
            )
          })}
        </div>
      )}
      {issues.next && (
        <div className="flex justify-center pt-1">
          <Button
            variant="outline"
            size="sm"
            disabled={issues.busy}
            onClick={() => void issues.more()}
          >
            {uiText('Load more')}
          </Button>
        </div>
      )}
      {notice && (
        <p role="status" className="text-xs text-ink-secondary">
          {notice}
        </p>
      )}
    </div>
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
          className="rounded-[var(--radius-control)] border border-status-error/30 bg-status-error/10 px-3 py-2 text-xs text-status-error"
        >
          {actions.error}
        </p>
      )}
      {actions.issue ? (
        <>
          <div className="flex flex-wrap items-end justify-between gap-3 rounded-[var(--radius-control)] border border-border-hairline bg-surface-l3 p-3">
            <div className="grid gap-1.5 text-xs">
              <span className="text-micro font-semibold uppercase tracking-wider text-ink-tertiary">
                {uiText('Status')}
              </span>
              <Select
                value={actions.stateId}
                disabled={disabled}
                onValueChange={actions.setStateId}
              >
                <SelectTrigger
                  aria-label={uiText('Status')}
                  className="h-8 w-52 bg-surface-l2 text-xs"
                >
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
            </div>
            <Button
              type="button"
              size="sm"
              className="h-8"
              disabled={disabled || actions.stateId === actions.issue.state.id}
              onClick={() => void actions.saveStatus()}
            >
              {uiText('Save status')}
            </Button>
          </div>
          {actions.issue.comments.length > 0 && (
            <div className="space-y-2">
              <p className="inline-flex items-center gap-1.5 text-micro font-semibold uppercase tracking-wider text-ink-tertiary">
                <MessageSquare aria-hidden="true" className="size-3" />
                Comments · {actions.issue.comments.length}
              </p>
              {actions.issue.comments.map((comment) => (
                <div
                  key={comment.id}
                  className="min-w-0 overflow-hidden rounded-[var(--radius-control)] border border-border-hairline bg-surface-l3 text-sm"
                >
                  <div className="border-b border-border-hairline bg-surface-l2/60 px-3 py-1.5 text-xs font-medium text-ink-primary">
                    {comment.author}
                  </div>
                  <p className="whitespace-pre-wrap break-words px-3 py-2.5 text-sm leading-relaxed text-ink-primary">
                    {comment.body}
                  </p>
                </div>
              ))}
            </div>
          )}
          <div className="space-y-2.5 rounded-[var(--radius-control)] border border-border-hairline bg-surface-l3 p-3">
            <label className="grid gap-1.5 text-xs font-medium text-ink-secondary">
              {uiText('Comment')}
              <Textarea
                className="min-w-0 bg-surface-l2 text-sm text-ink-primary"
                rows={3}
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
