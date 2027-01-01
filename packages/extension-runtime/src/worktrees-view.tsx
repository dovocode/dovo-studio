import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Copy, FolderOpen, MessageSquare, Terminal } from 'lucide-react'
import { useApplicationState } from '@dovo/studio-core/state'
import { responses, useStudioHost, type WorkspaceContextValue } from '@dovo/studio-core'
import { useSelectedWorkspace } from './workspace-selector'
import {
  runtimeComputerName,
  worktreeListSchema,
  type RepositoryOpenTarget,
  type WorktreeList,
} from '@dovo/protocol'
import {
  Button,
  Checkbox,
  ChoicePicker,
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  Input,
} from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import { HostPage } from './host-page'
import { WorktreePreferences } from './runtime-preferences'
import {
  filterAndSortWorktrees,
  isRemovableWorktree,
  reconcileSelectedWorktrees,
  totalReclaimableBytes,
  type WorktreeSortMode,
} from './worktrees-refinements'

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1024
  let unitIndex = 0
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024
    unitIndex += 1
  }
  return `${value >= 100 ? value.toFixed(0) : value.toFixed(1)} ${units[unitIndex]}`
}

export default function WorktreesView({ entityId }: { entityId?: string }) {
  const [revision, setRevision] = useState(0)
  return (
    <HostPage
      initialRuntimeId={entityId}
      saveInfo="Saved automatically. Text fields save on Enter or when you leave the field."
      title="Worktrees"
      description="Manage thread checkouts, branch names and cleanup on this computer."
    >
      <div className="space-y-5">
        <WorktreePreferences
          showSaveInfo={false}
          onSaved={() => setRevision((value) => value + 1)}
        />
        <WorktreeList revision={revision} />
      </div>
    </HostPage>
  )
}

const stateLabels = {
  active: 'In use',
  archived: 'Thread archived',
  missing: 'Orphaned',
} as const

function selectWorktreeListWorkspace(store: WorkspaceContextValue) {
  return {
    request: store.request,
    connected: store.connected,
    connection: store.connection,
    activeRuntimeId: store.activeRuntimeId,
    runtimeRegistry: store.runtimeRegistry,
    switchRuntime: store.switchRuntime,
    computerName: runtimeComputerName({ snapshot: store.snapshot }),
    platform: store.snapshot?.buildEnvironment?.platform,
  }
}

function WorktreeList({ revision }: { revision: number }) {
  const uiText = useInterfaceText()
  const host = useStudioHost()

  const {
    request,
    connected,
    connection,
    activeRuntimeId,
    runtimeRegistry,
    switchRuntime,
    computerName,
    platform,
  } = useSelectedWorkspace(selectWorktreeListWorkspace)
  const [list, setList] = useApplicationState<WorktreeList | null>(null)
  const [orphanedOnly, setOrphanedOnly] = useApplicationState(false)
  const [query, setQuery] = useState('')
  const [sortMode, setSortMode] = useState<WorktreeSortMode>('status')
  const [selectedPaths, setSelectedPaths] = useState<string[]>([])
  const [busy, setBusy] = useApplicationState('')
  const [removal, setRemoval] = useApplicationState<string[]>([])
  const [error, setError] = useApplicationState('')
  const [copiedPath, setCopiedPath] = useState('')
  const [terminalBusy, setTerminalBusy] = useState('')
  const openThread = async (taskId: string) => {
    if (activeRuntimeId && activeRuntimeId !== runtimeRegistry.activeId)
      await switchRuntime(activeRuntimeId)
    host.navigate({ viewId: 'tasks', entityId: taskId })
  }
  const openTerminal = async (taskId: string) => {
    if (!connected || terminalBusy) return
    setTerminalBusy(taskId)
    setError('')
    try {
      await request('/api/terminals/ensure', { taskId }, responses.terminal)
      await openThread(taskId)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setTerminalBusy('')
    }
  }
  const revealFolder = async (folderPath: string) => {
    if (!host.repositoryOpener) return
    setError('')
    const folderTarget: RepositoryOpenTarget =
      platform === 'windows' ? 'explorer' : platform === 'linux' ? 'file-manager' : 'finder'
    try {
      await host.repositoryOpener.open({
        path: folderPath,
        runtimeId: activeRuntimeId ?? runtimeRegistry.activeId ?? 'local',
        kind: 'folder',
        target: folderTarget,
      })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }
  const load = useCallback(
    async (clearError = true) => {
      if (clearError) setError('')
      try {
        setList(await request('/api/scm/worktrees/read', {}, worktreeListSchema))
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause))
      }
    },
    [request],
  )
  useEffect(() => {
    if (connected) void load()
  }, [connected, load, revision])
  const visible = useMemo(
    () =>
      filterAndSortWorktrees(list?.worktrees ?? [], {
        query,
        orphanedOnly,
        sort: sortMode,
      }),
    [list?.worktrees, query, orphanedOnly, sortMode],
  )
  const removable = useMemo(() => visible.filter((item) => isRemovableWorktree(item)), [visible])
  const removablePaths = useMemo(() => removable.map((item) => item.path), [removable])
  const effectiveSelected = useMemo(
    () => reconcileSelectedWorktrees(selectedPaths, removablePaths),
    [selectedPaths, removablePaths],
  )
  const reclaimableBytes = useMemo(() => totalReclaimableBytes(removable), [removable])
  const selectedReclaimableBytes = useMemo(
    () => totalReclaimableBytes(removable.filter((item) => effectiveSelected.includes(item.path))),
    [removable, effectiveSelected],
  )
  const toggleWorktreeSelection = (path: string, checked: boolean) => {
    setSelectedPaths((current) => {
      const set = new Set(reconcileSelectedWorktrees(current, removablePaths))
      if (checked) set.add(path)
      else set.delete(path)
      return [...set]
    })
  }
  const remove = async (paths: string[]) => {
    setError('')
    for (const path of paths) {
      setBusy(path)
      try {
        await request('/api/scm/worktrees/remove', { path, orphanOnly: orphanedOnly }, responses.ok)
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause))
        break
      }
    }
    setBusy('')
    setSelectedPaths((current) => current.filter((path) => !paths.includes(path)))
    await load(false)
  }
  if (!list)
    return (
      <p
        role={error ? 'alert' : 'status'}
        className={error ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}
      >
        {error || (connected ? 'Loading worktrees…' : 'Reconnect this computer to list worktrees.')}
      </p>
    )
  const groups = [
    ['Can be removed', visible.filter((item) => removable.includes(item))],
    ['In use or changed', visible.filter((item) => !removable.includes(item))],
  ] as const
  return (
    <section className="space-y-5" aria-label="Thread worktrees">
      <div>
        <h2 className="text-sm font-semibold">Thread worktrees</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Only unused, clean Dovo checkouts can be removed. Branches are kept; ignored local files
          are deleted.
        </p>
      </div>
      {!connected && (
        <p role="status" className="text-xs text-muted-foreground">
          Offline · Showing saved worktrees. Reconnect this computer to remove them.
        </p>
      )}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Input
            aria-label="Filter worktrees"
            placeholder="Filter by branch, repo, or path…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="h-8 min-w-48 flex-1 text-xs"
          />
          <ChoicePicker
            aria-label="Sort worktrees"
            value={sortMode}
            onValueChange={(value) => {
              if (value === 'status' || value === 'size' || value === 'path') {
                setSortMode(value)
              }
            }}
            className="h-8 w-auto text-xs"
          >
            <option value="status">Sort: Status</option>
            <option value="size">Sort: Disk size</option>
            <option value="path">Sort: Path</option>
          </ChoicePicker>
          <label className="flex items-center gap-2 text-xs">
            <Checkbox
              checked={orphanedOnly}
              onCheckedChange={(checked) => setOrphanedOnly(checked === true)}
            />
            Show orphaned only
          </label>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">
            {visible.length} worktree{visible.length === 1 ? '' : 's'}. New worktrees use{' '}
            <code className="font-mono">{list.root}</code>
            {list.rootSource ? ` (${list.rootSource})` : ''}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {removable.length > 0 && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-8 text-xs"
                onClick={() =>
                  setSelectedPaths(
                    effectiveSelected.length === removablePaths.length ? [] : removablePaths,
                  )
                }
              >
                {effectiveSelected.length === removablePaths.length
                  ? 'Clear selection'
                  : 'Select all removable'}
              </Button>
            )}
            {effectiveSelected.length > 0 && (
              <Button
                type="button"
                size="sm"
                variant="destructive"
                disabled={!!busy || !connected}
                onClick={() => setRemoval(effectiveSelected)}
              >
                Remove selected ({effectiveSelected.length}
                {selectedReclaimableBytes > 0 ? ` · ${formatBytes(selectedReclaimableBytes)}` : ''})
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              disabled={!removable.length || !!busy || !connected}
              onClick={() => setRemoval(removable.map((item) => item.path))}
            >
              {orphanedOnly ? 'Remove clean orphans' : 'Remove unused clean worktrees'} (
              {removable.length}
              {reclaimableBytes > 0 ? ` · ${formatBytes(reclaimableBytes)}` : ''})
            </Button>
          </div>
        </div>
      </div>
      <Dialog
        open={removal.length > 0}
        onOpenChange={(open) => {
          if (!open && !busy) setRemoval([])
        }}
      >
        <DialogContent className="flex max-h-[85dvh] flex-col overflow-hidden">
          <DialogTitle className="shrink-0">
            {uiText('Remove')} {removal.length} worktree{removal.length === 1 ? '' : 's'} on{' '}
            {computerName || connection?.address}?
          </DialogTitle>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            <DialogDescription>
              Only unused, clean Dovo checkouts are removed. Branches are kept. Ignored local files
              in these checkouts are deleted.
            </DialogDescription>
          </div>
          <DialogFooter className="shrink-0">
            <Button variant="ghost" disabled={!!busy} onClick={() => setRemoval([])}>
              {uiText('Cancel')}
            </Button>
            <Button
              variant="destructive"
              disabled={!!busy || !connected}
              onClick={() => {
                void remove(removal).then(() => setRemoval([]))
              }}
            >
              {busy ? 'Removing…' : 'Remove worktrees'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      {!visible.length && (
        <p className="text-sm text-muted-foreground">
          {orphanedOnly
            ? 'No orphaned worktrees on this computer.'
            : 'No thread worktrees on this computer.'}
        </p>
      )}
      {groups.map(([title, items]) =>
        items.length ? (
          <section key={title} className="space-y-2">
            <h2 className="text-xs font-medium text-muted-foreground">{title}</h2>
            <ul className="divide-y divide-border-hairline rounded-[var(--radius-card)] border border-border-hairline bg-surface-l3">
              {items.map((item) => {
                const canRemove = removable.includes(item)
                const isSelected = effectiveSelected.includes(item.path)
                return (
                  <li key={item.path} className="space-y-2 px-4 py-3">
                    <div className="flex flex-wrap items-start gap-3">
                      {canRemove && (
                        <div className="pt-0.5">
                          <Checkbox
                            aria-label={`Select worktree ${item.taskTitle ?? item.branch}`}
                            checked={isSelected}
                            disabled={!!busy || !connected}
                            onCheckedChange={(checked) =>
                              toggleWorktreeSelection(item.path, checked === true)
                            }
                          />
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="break-words text-sm font-medium">
                            {item.taskTitle ?? item.branch}
                          </p>
                          {item.sizeBytes !== undefined && (
                            <span className="rounded bg-surface-l2 px-1.5 py-0.5 font-mono text-micro tabular-nums text-muted-foreground">
                              {formatBytes(item.sizeBytes)}
                            </span>
                          )}
                        </div>
                        <p className="truncate text-xs text-muted-foreground">
                          {item.repositoryName} · {item.branch} · {stateLabels[item.state]}
                          {item.dirty
                            ? ` · ${item.dirtyCount ? `${item.dirtyCount} uncommitted changes` : 'Uncommitted changes'}`
                            : ''}
                          {item.prunable ? ' · Checkout directory missing' : ''}
                          {item.retainedLocation ? ' · Retained previous location' : ''}
                        </p>
                        <p
                          title={item.path}
                          className="truncate font-mono text-micro text-muted-foreground"
                        >
                          {item.path}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1">
                        {item.taskId && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 gap-1 px-2 text-xs"
                            onClick={() => void openThread(item.taskId!)}
                          >
                            <MessageSquare aria-hidden="true" className="size-3" />
                            Thread
                          </Button>
                        )}
                        {item.taskId && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 gap-1 px-2 text-xs"
                            disabled={!connected || terminalBusy === item.taskId}
                            onClick={() => void openTerminal(item.taskId!)}
                          >
                            <Terminal aria-hidden="true" className="size-3" />
                            {terminalBusy === item.taskId ? 'Opening…' : 'Terminal'}
                          </Button>
                        )}
                        {host.repositoryOpener && !item.prunable && (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 gap-1 px-2 text-xs"
                            onClick={() => void revealFolder(item.path)}
                          >
                            <FolderOpen aria-hidden="true" className="size-3" />
                            Reveal
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 gap-1 px-2 text-xs"
                          onClick={() => {
                            void copyTextToClipboard(item.path)
                              .then(() => {
                                setCopiedPath(item.path)
                                setTimeout(
                                  () => setCopiedPath((curr) => (curr === item.path ? '' : curr)),
                                  1500,
                                )
                              })
                              .catch(() => {})
                          }}
                        >
                          <Copy aria-hidden="true" className="size-3" />
                          {copiedPath === item.path ? 'Copied' : 'Copy path'}
                        </Button>
                        {canRemove && (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={!!busy || !connected}
                            aria-label={`Remove ${item.taskTitle ?? item.branch}`}
                            onClick={() => setRemoval([item.path])}
                          >
                            {busy === item.path ? 'Removing…' : uiText('Remove')}
                          </Button>
                        )}
                      </div>
                    </div>
                    {item.dirty && item.dirtyFiles && item.dirtyFiles.length > 0 && (
                      <details className="rounded-md border border-border-hairline bg-surface-l2/60 px-2.5 py-1.5 text-xs">
                        <summary className="cursor-pointer font-medium text-ink-secondary">
                          Modified files ({item.dirtyCount ?? item.dirtyFiles.length})
                        </summary>
                        <ul className="mt-1.5 max-h-36 space-y-0.5 overflow-y-auto font-mono text-micro text-muted-foreground">
                          {item.dirtyFiles.map((filePath) => (
                            <li key={filePath} className="truncate">
                              {filePath}
                            </li>
                          ))}
                          {item.dirtyCount !== undefined &&
                            item.dirtyCount > item.dirtyFiles.length && (
                              <li className="font-sans text-ink-tertiary">
                                +{item.dirtyCount - item.dirtyFiles.length} more modified files
                              </li>
                            )}
                        </ul>
                      </details>
                    )}
                  </li>
                )
              })}
            </ul>
          </section>
        ) : null,
      )}
    </section>
  )
}
