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
import { Check, ChevronRight, Copy, ExternalLink, Search, X } from 'lucide-react'
import { resolveIssueStatusTone, type IssueStatusTone } from './issue-badges'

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
        <LinearList key={id} source={source} selection={selected.input} />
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
      </form>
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
                <summary className="flex cursor-pointer list-none items-baseline gap-2.5 py-2 text-left text-xs [&::-webkit-details-marker]:hidden">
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
