import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import {
  watchRuntimeSettled,
  watchRuntimeTask,
  type BrowserWebsiteCustomization,
} from '@dovo/protocol'
import {
  createTask,
  resolveTaskDefaults,
  useCachedTask,
  useStudioHost,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import { useSelectedWorkspace, useWorkspaceLiveRef } from '../workspace-selector'
import {
  Button,
  IconButton,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  cn,
} from '@dovo/studio-ui'

const EMPTY_THREAD_PROJECT = '__empty__'
import { ArrowUpRight, X } from 'lucide-react'
import { collectTasks, taskSources } from '../list/task-collection'
import { ConversationToolsMenu } from '../detail/thread-tools-menu'
import type { ConversationActions } from '../detail/thread-workspace-actions'
import type { BrowserTab } from './shared-browser-tabs'
import { websiteCustomizationProposal } from '@dovo/protocol'
const Conversation = lazy(() =>
  import('../detail/task-conversation').then((module) => ({ default: module.TaskConversation })),
)

type Insert = { id: string; text: string }

/** Beside a web page the panel needs its own surface. In the tools pane it uses the pane's. */
const panelClass = (terminal: BrowserThreadPanelProps['terminal'], className: string) =>
  cn('flex h-full flex-col', !terminal && 'border-l border-border-hairline bg-card', className)
export function BrowserThreadPanel({
  runtimeId,
  ...props
}: BrowserThreadPanelProps & { runtimeId?: string | null }) {
  const { owner, activeRuntimeId, switchRuntime } = useSelectedWorkspace(
    (store: WorkspaceContextValue) => ({
      owner: store.runtimeRegistry.profiles.find((profile) => profile.id === runtimeId),
      activeRuntimeId: store.activeRuntimeId,
      switchRuntime: store.switchRuntime,
    }),
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const label = props.terminal ? 'Side thread' : 'Thread for this tab'
  if (owner && activeRuntimeId === owner.id)
    return <OwnedBrowserThreadPanel key={owner.id} {...props} runtimeId={owner.id} />
  return (
    <aside
      aria-label={props.terminal ? label : 'Browser tab thread'}
      className={panelClass(props.terminal, 'gap-3 p-3 text-sm')}
    >
      <div className="flex items-center justify-between">
        <span>{label}</span>
        {props.onClose && (
          <IconButton label="Close tab thread panel" onClick={props.onClose}>
            <X size={15} />
          </IconButton>
        )}
      </div>
      <p>
        {owner
          ? `Use ${owner.name} to edit a thread on this ${props.terminal ? 'terminal’s' : 'tab’s'} computer.`
          : `Connect this ${props.terminal ? 'terminal’s' : 'tab’s'} computer to link a thread.`}
      </p>
      {owner && (
        <Button
          disabled={busy}
          onClick={() => {
            setBusy(true)
            setError('')
            void switchRuntime(owner.id)
              .catch((cause) => setError(String(cause)))
              .finally(() => setBusy(false))
          }}
        >
          Use {owner.name}
        </Button>
      )}
      {error && <p role="alert">{error}</p>}
    </aside>
  )
}

type BrowserThreadPanelProps = {
  thread?: BrowserTab['thread']
  onThread: (thread: NonNullable<BrowserTab['thread']>) => void
  onClose?: () => void
  onBrowser: (url: string) => void
  terminal?: { repositoryId?: string; worktree?: string }
  insert?: Insert | null
  onInserted?: () => void
  websiteOrigin?: string
  onProposal?: (website: BrowserWebsiteCustomization) => void
}

const selectOwnedPanel = (store: WorkspaceContextValue) => ({
  repositories: store.workspace.repositories,
  connected: store.connected,
  connection: store.connection,
})

function BrowserThreadChoices({
  runtimeId,
  query,
  onSelect,
}: {
  runtimeId: string
  query: string
  onSelect: (thread: NonNullable<BrowserTab['thread']>) => void
}) {
  const { workspace, snapshot, runtimes, activeRuntimeId, connected, connection } =
    useSelectedWorkspace((store: WorkspaceContextValue) => ({
      workspace: store.workspace,
      snapshot: store.snapshot,
      runtimes: store.runtimes,
      activeRuntimeId: store.activeRuntimeId,
      connected: store.connected,
      connection: store.connection,
    }))
  const entries = useMemo(
    () =>
      collectTasks(
        taskSources({ workspace, snapshot, runtimes, activeRuntimeId, connected, connection }),
      ).filter((entry) => entry.source.runtimeId === runtimeId),
    [workspace, snapshot, runtimes, activeRuntimeId, connected, connection, runtimeId],
  )
  const lowered = query.toLowerCase()
  return (
    <>
      {entries
        .filter(
          (entry) =>
            !entry.task.archived &&
            `${entry.task.title} ${entry.projectName} ${entry.source.name}`
              .toLowerCase()
              .includes(lowered),
        )
        .map((entry) => (
          <button
            key={entry.key}
            type="button"
            className="block w-full rounded p-2 text-left text-sm hover:bg-accent disabled:opacity-50"
            disabled={!entry.source.online}
            onClick={() => onSelect({ id: entry.task.id, runtimeId: entry.source.runtimeId })}
          >
            <span className="block truncate">{entry.task.title || 'Untitled thread'}</span>
            <span className="block truncate text-xs text-muted-foreground">
              {entry.projectName} · {entry.source.name}
            </span>
          </button>
        ))}
    </>
  )
}

function OwnedBrowserThreadPanel({
  runtimeId,
  thread,
  onThread,
  onClose,
  onBrowser,
  terminal,
  insert,
  onInserted,
  websiteOrigin,
  onProposal,
}: BrowserThreadPanelProps & { runtimeId: string }) {
  const uiText = useInterfaceText()

  const { repositories, connected, connection } = useSelectedWorkspace(selectOwnedPanel)
  const workspaceRef = useWorkspaceLiveRef()
  const matchingThread = thread?.runtimeId === runtimeId ? thread : undefined
  const [choosing, setChoosing] = useState(!matchingThread)
  const [query, setQuery] = useState('')
  const [error, setError] = useState('')
  const [pickedProject, setProjectId] = useState<string>()
  const projectId =
    pickedProject ??
    terminal?.repositoryId ??
    repositories.find((repo) => repo.kind === 'scratch')?.id ??
    ''
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (choosing && connection) return watchRuntimeSettled(connection)
  }, [choosing, connection])
  const create = async () => {
    const store = workspaceRef.current
    const repository = store.workspace.repositories.find((repo) => repo.id === projectId)
    if (!repository || busy) return
    setBusy(true)
    setError('')
    try {
      const task = createTask({
        title: terminal ? 'Terminal side thread' : 'Website thread',
        objective: '',
        agentId: '',
        ...resolveTaskDefaults(store.snapshot?.defaults, repository),
        repositoryId: repository.id,
        ...(terminal && repository.id === terminal.repositoryId
          ? {
              execution: terminal.worktree ? ('worktree' as const) : ('main' as const),
              existingWorktreePath: terminal.worktree,
            }
          : {}),
      })
      store.setWorkspace((workspace) => ({ ...workspace, tasks: [task, ...workspace.tasks] }))
      // The browser stays mounted; a failed sync leaves the new draft available locally.
      onThread({ id: task.id, runtimeId: store.activeRuntimeId })
      setChoosing(false)
      await store.flush()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }
  const content = matchingThread && (
    <ThreadConversation
      key={JSON.stringify(matchingThread)}
      id={matchingThread.id}
      onBrowser={onBrowser}
      insert={insert}
      onInserted={onInserted}
      websiteOrigin={websiteOrigin}
      onProposal={onProposal}
    />
  )
  return (
    <aside
      aria-label={terminal ? 'Side thread' : 'Browser tab thread'}
      className={panelClass(terminal, 'min-h-0')}
    >
      <header className="studio-thread-tools-header flex shrink-0 items-center gap-2 border-b border-border-hairline px-3 py-2 text-xs">
        <span className="min-w-0 flex-1 truncate font-medium">
          {terminal ? 'Side thread' : 'Thread for this tab'}
        </span>
        {matchingThread && (
          <Button size="sm" variant="ghost" onClick={() => setChoosing(!choosing)}>
            {choosing ? uiText('Back') : 'Change thread'}
          </Button>
        )}
        {onClose && (
          <IconButton label="Close tab thread panel" onClick={onClose}>
            <X size={15} />
          </IconButton>
        )}
      </header>
      {error && (
        <p role="alert" className="p-2 text-xs text-destructive">
          {error}
        </p>
      )}
      {thread && !matchingThread && (
        <p role="status" className="p-3 text-sm">
          Choose a thread on this {terminal ? 'terminal’s' : 'tab’s'} computer. The saved thread
          belongs to another computer.
        </p>
      )}
      {choosing ? (
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
          {insert && (
            <p className="text-xs text-muted-foreground">
              Choose or create a thread to review the website customization request before sending.
            </p>
          )}
          <div className="grid gap-1 text-xs">
            <span>Project for new thread</span>
            <Select
              value={projectId || EMPTY_THREAD_PROJECT}
              disabled={busy}
              onValueChange={(value) => setProjectId(value === EMPTY_THREAD_PROJECT ? '' : value)}
            >
              <SelectTrigger
                aria-label={terminal ? 'Project for side thread' : 'Project for tab thread'}
                className="text-xs"
              >
                <SelectValue placeholder="Choose project…" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={EMPTY_THREAD_PROJECT}>Choose project…</SelectItem>
                {repositories.map((repo) => (
                  <SelectItem key={repo.id} value={repo.id}>
                    {repo.kind === 'scratch' ? 'No Project' : repo.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button
            size="sm"
            disabled={!projectId || !connected || busy}
            onClick={() => void create()}
          >
            {terminal ? 'Create side thread' : 'Create thread for tab'}
          </Button>
          <Input
            aria-label={terminal ? 'Find side thread' : 'Find thread for tab'}
            placeholder="Search threads…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <BrowserThreadChoices
            runtimeId={runtimeId}
            query={query}
            onSelect={(selected) => {
              onThread(selected)
              setChoosing(false)
            }}
          />
        </div>
      ) : (
        content
      )}
    </aside>
  )
}

function ThreadConversation({
  id,
  onBrowser,
  insert,
  onInserted,
  websiteOrigin,
  onProposal,
}: {
  id: string
  onBrowser: (url: string) => void
  insert?: Insert | null
  onInserted?: () => void
  websiteOrigin?: string
  onProposal?: (website: BrowserWebsiteCustomization) => void
}) {
  const { rawTask, connection, activeRuntimeId } = useSelectedWorkspace(
    (store: WorkspaceContextValue) => ({
      rawTask: store.workspace.tasks.find((task) => task.id === id),
      connection: store.connection,
      activeRuntimeId: store.activeRuntimeId,
    }),
  )
  const host = useStudioHost()
  const [actions, setActions] = useState<ConversationActions | null>(null)
  const { task, loaded, error, retry, retrying, retryError, unauthorized } = useCachedTask(rawTask)
  useEffect(() => {
    if (connection) return watchRuntimeTask(connection, id)
  }, [connection, id])
  if (!task)
    return (
      <p role="status" className="p-3 text-sm">
        This thread is unavailable. Reconnect its computer or choose another thread.
      </p>
    )
  const proposal = websiteOrigin && websiteCustomizationProposal(task.messages, websiteOrigin)
  const open = () =>
    host.openThread?.({ threadId: task.id, runtimeId: activeRuntimeId, title: task.title })
  return (
    <>
      <div className="flex shrink-0 items-center gap-2 border-b border-border-hairline px-3 py-1">
        <span className="min-w-0 flex-1 truncate text-xs">{task.title || 'Untitled thread'}</span>
        {proposal && (
          <Button size="sm" variant="outline" onClick={() => onProposal?.(proposal)}>
            Review website changes
          </Button>
        )}
        <ConversationToolsMenu title={task.title || 'Untitled thread'} actions={actions} />
        <IconButton label="Open full thread" onClick={open}>
          <ArrowUpRight size={14} />
        </IconButton>
      </div>
      <div className="min-h-0 flex-1">
        <Suspense fallback={<p className="p-3 text-sm">Loading thread…</p>}>
          <Conversation
            task={task}
            historyLoaded={loaded}
            historyError={error}
            onRetryHistory={retry}
            historyRetrying={retrying}
            historyRetryError={retryError}
            historyUnauthorized={unauthorized}
            visible
            onReview={open}
            onArtifact={open}
            onTerminal={open}
            onBrowser={onBrowser}
            onWorkspaceActions={setActions}
            composerInsert={insert}
            onComposerInsertApplied={onInserted}
          />
        </Suspense>
      </div>
    </>
  )
}
