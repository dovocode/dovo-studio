import { runtimePreferencesSchema } from '@dovo/protocol'
import { useEffect, useMemo, useRef } from 'react'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useApplicationState } from '@dovo/studio-core/state'
import { readAppPreferences, responses, useRuntimeSources } from '@dovo/studio-core'
import { useSelectedWorkspace } from '../workspace-selector'
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Input,
  SettingsPage,
} from '@dovo/studio-ui'
import { Archive, Search, Trash2 } from 'lucide-react'
import { OpenThreadArchive } from './thread-archive-dialog'

type BusyState =
  | { kind: 'restore' | 'delete' | 'prepare-delete'; key: string }
  | { kind: 'bulk-restore' | 'bulk-delete' }
  | null

/** Archived threads across every computer, restorable or deletable in place (Codex and T3 Code
 * keep this in settings rather than as a thread-list filter). */
export default function ArchivedTasksView() {
  const uiText = useInterfaceText()
  const sources = useRuntimeSources()
  const { readRuntime, refreshRuntime } = useSelectedWorkspace((store) => ({
    readRuntime: store.readRuntime,
    refreshRuntime: store.refreshRuntime,
  }))
  const [query, setQuery] = useApplicationState('')
  const [busy, setBusy] = useApplicationState<BusyState>(null)
  const [error, setError] = useApplicationState('')
  const [selected, setSelected] = useApplicationState<readonly string[]>([])
  const [deleteTargetKey, setDeleteTargetKey] = useApplicationState<string | null>(null)
  const [removeWorktrees, setRemoveWorktrees] = useApplicationState(false)
  const [bulkDeleteOpen, setBulkDeleteOpen] = useApplicationState(false)
  const [dialogError, setDialogError] = useApplicationState('')
  const mounted = useRef(true)
  const busyLock = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return sources
      .flatMap((source) => {
        const projects = new Map(
          (source.snapshot?.workspace.repositories ?? []).map((repo) => [repo.id, repo.name]),
        )
        return (source.snapshot?.workspace.tasks ?? [])
          .filter(
            (task) =>
              task.archivedAt &&
              !task.example &&
              !task.delegation &&
              !task.botJob &&
              !task.botMention,
          )
          .map((task) => ({
            key: JSON.stringify([source.profile.id, task.id]),
            source,
            task,
            project: projects.get(task.repositoryId) ?? 'No project',
          }))
      })
      .filter(
        (row) =>
          !needle ||
          `${row.task.title} ${row.project} ${row.source.name}`.toLowerCase().includes(needle),
      )
      .sort((a, b) => (b.task.archivedAt ?? '').localeCompare(a.task.archivedAt ?? ''))
  }, [sources, query])
  type ArchivedRow = (typeof rows)[number]
  const canRestore = (row: ArchivedRow) =>
    row.source.connected &&
    !row.task.replica &&
    row.task.status !== 'running' &&
    row.task.machineHandoff?.state !== 'moved'
  const canDelete = (row: ArchivedRow) =>
    row.source.connected &&
    !row.task.replica &&
    row.task.status !== 'running' &&
    row.task.machineHandoff?.state !== 'preparing'
  const canSelect = (row: ArchivedRow) => canRestore(row) || canDelete(row)

  const archiveReader = sources.find(
    (source) => source.connected && source.snapshot?.compressedThreadArchiveSupported,
  )
  const selectableRows = rows.filter(canSelect)
  const selectedSet = new Set(selected)
  const visibleSelected = rows.filter((row) => selectedSet.has(row.key) && canSelect(row))
  const bulkRestorable = visibleSelected.filter(canRestore)
  const bulkDeletable = visibleSelected.filter(canDelete)
  const allVisibleSelected =
    selectableRows.length > 0 && visibleSelected.length === selectableRows.length
  const deleteTarget = deleteTargetKey ? rows.find((row) => row.key === deleteTargetKey) : undefined
  const supportsWorktreeOverride =
    deleteTarget?.source.snapshot?.worktreeDeletionOverrideSupported === true

  useEffect(() => {
    if (deleteTargetKey && !deleteTarget && !busy) {
      setDeleteTargetKey(null)
      setDialogError('')
    }
  }, [deleteTargetKey, deleteTarget, busy, setDeleteTargetKey, setDialogError])

  useEffect(() => {
    if (bulkDeleteOpen && !bulkDeletable.length && !busy) {
      setBulkDeleteOpen(false)
      setDialogError('')
    }
  }, [bulkDeleteOpen, bulkDeletable.length, busy, setBulkDeleteOpen, setDialogError])

  const removeFromSelection = (key: string) =>
    setSelected((current) => (current.includes(key) ? current.filter((id) => id !== key) : current))
  const toggleSelected = (key: string) =>
    setSelected((current) =>
      current.includes(key) ? current.filter((id) => id !== key) : [...current, key],
    )
  const toggleSelectAll = () => {
    if (allVisibleSelected) {
      const visible = new Set(selectableRows.map((row) => row.key))
      setSelected((current) => current.filter((key) => !visible.has(key)))
    } else {
      setSelected((current) => {
        const next = new Set(current)
        for (const row of selectableRows) next.add(row.key)
        return [...next]
      })
    }
  }

  const restore = async (row: ArchivedRow) => {
    if (busyLock.current || !canRestore(row)) return
    busyLock.current = true
    setBusy({ kind: 'restore', key: row.key })
    setError('')
    try {
      await readRuntime(
        row.source.profile,
        '/api/tasks/lifecycle',
        { id: row.task.id, action: 'restore' },
        responses.ok,
      )
      if (mounted.current) removeFromSelection(row.key)
      await refreshRuntime(row.source.profile)
    } catch (cause) {
      if (mounted.current) setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      busyLock.current = false
      if (mounted.current) setBusy(null)
    }
  }

  const deleteRow = async (
    row: ArchivedRow,
    options?: { overrideWorktrees?: boolean; fromDialog?: boolean },
  ) => {
    if (busyLock.current || !canDelete(row)) return
    busyLock.current = true
    setBusy({ kind: 'delete', key: row.key })
    setError('')
    setDialogError('')
    try {
      await readRuntime(
        row.source.profile,
        '/api/tasks/lifecycle',
        {
          id: row.task.id,
          action: 'delete',
          ...(options?.overrideWorktrees === undefined
            ? {}
            : { removeWorktrees: options.overrideWorktrees }),
        },
        responses.ok,
      )
      if (mounted.current) {
        removeFromSelection(row.key)
        if (options?.fromDialog) setDeleteTargetKey(null)
      }
      await refreshRuntime(row.source.profile)
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause)
      if (mounted.current) {
        if (options?.fromDialog) setDialogError(message)
        else setError(message)
      }
    } finally {
      busyLock.current = false
      if (mounted.current) setBusy(null)
    }
  }

  const requestDelete = async (row: ArchivedRow) => {
    if (busyLock.current || !canDelete(row)) return
    setError('')
    setDialogError('')
    if (!readAppPreferences().confirmDelete) {
      await deleteRow(row)
      return
    }
    if (row.source.snapshot?.worktreeDeletionOverrideSupported === true) {
      busyLock.current = true
      setBusy({ kind: 'prepare-delete', key: row.key })
      try {
        const preferences = await readRuntime(
          row.source.profile,
          '/api/runtime/preferences/read',
          {},
          runtimePreferencesSchema,
        )
        if (!mounted.current) return
        setRemoveWorktrees(preferences.removeWorktreesOnThreadDelete)
        setDeleteTargetKey(row.key)
      } catch (cause) {
        if (mounted.current) setError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        busyLock.current = false
        if (mounted.current) setBusy(null)
      }
      return
    }
    setRemoveWorktrees(false)
    setDeleteTargetKey(row.key)
  }

  const runBulk = async (action: 'restore' | 'delete', targets: readonly ArchivedRow[]) => {
    if (busyLock.current || !targets.length) return
    busyLock.current = true
    setBusy({ kind: action === 'delete' ? 'bulk-delete' : 'bulk-restore' })
    setError('')
    setDialogError('')
    const touched = new Map(targets.map((row) => [row.source.profile.id, row.source.profile]))
    let completed = 0
    try {
      for (const row of targets) {
        await readRuntime(
          row.source.profile,
          '/api/tasks/lifecycle',
          { id: row.task.id, action },
          responses.ok,
        )
        completed += 1
        if (mounted.current) removeFromSelection(row.key)
      }
      if (mounted.current && action === 'delete') setBulkDeleteOpen(false)
    } catch (cause) {
      const detail = cause instanceof Error ? cause.message : String(cause)
      const message =
        completed > 0
          ? `${completed} of ${targets.length} ${action === 'delete' ? 'deleted' : 'restored'}. ${detail}`
          : detail
      if (mounted.current) {
        if (action === 'delete') setDialogError(message)
        else setError(message)
      }
    } finally {
      await Promise.allSettled([...touched.values()].map((profile) => refreshRuntime(profile)))
      busyLock.current = false
      if (mounted.current) setBusy(null)
    }
  }

  const restoreTitle = (row: ArchivedRow) => {
    if (!row.source.connected) return `${row.source.name} is offline`
    if (row.task.replica) return 'Managed on another computer'
    if (row.task.machineHandoff?.state === 'moved') return 'Moved to another computer'
    return undefined
  }
  const deleteTitle = (row: ArchivedRow) => {
    if (!row.source.connected) return `${row.source.name} is offline`
    if (row.task.replica) return 'Managed on another computer'
    if (row.task.machineHandoff?.state === 'preparing') return 'Transfer in progress'
    return undefined
  }

  return (
    <SettingsPage
      title={uiText('Archived threads')}
      description="Archived threads from all your computers. Restore one to return it to your thread list, or delete it permanently."
    >
      <p className="text-xs text-muted-foreground">
        Conversations are kept until deleted. If a thread’s checkout was cleaned up, restoring it
        recreates the checkout from the saved branch.
      </p>
      {sources.some((source) => !source.connected) && (
        <p role="status" className="text-xs text-muted-foreground">
          Offline computers show saved threads. Reconnect them to restore or delete a thread.
        </p>
      )}
      {archiveReader && (
        <div className="flex flex-wrap items-center gap-2">
          <OpenThreadArchive profile={archiveReader.profile} readRuntime={readRuntime} />
          <p className="text-xs text-muted-foreground">
            {uiText('Reads a .dovo-thread.gz file. It does not add a thread.')}
          </p>
        </div>
      )}
      <div className="relative">
        <Search
          aria-hidden="true"
          className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          aria-label={uiText('Search archived threads')}
          placeholder={uiText('Search archived threads')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="pl-8"
        />
      </div>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      {!!rows.length && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p role="status" className="text-xs text-muted-foreground">
            {rows.length} archived thread{rows.length === 1 ? '' : 's'}
            {query.trim() ? ' matching your search' : ''}
            {visibleSelected.length ? ` · ${visibleSelected.length} selected` : ''}
          </p>
          {selectableRows.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={!!busy}
                onClick={toggleSelectAll}
              >
                {allVisibleSelected ? uiText('Clear selection') : 'Select all'}
              </Button>
              {visibleSelected.length > 0 && (
                <>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={!!busy || !bulkRestorable.length}
                    onClick={() => void runBulk('restore', bulkRestorable)}
                  >
                    {busy?.kind === 'bulk-restore' ? 'Restoring…' : 'Restore selected'}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    disabled={!!busy || !bulkDeletable.length}
                    onClick={() => {
                      setDialogError('')
                      setBulkDeleteOpen(true)
                    }}
                  >
                    {busy?.kind === 'bulk-delete' ? 'Deleting…' : 'Delete selected'}
                  </Button>
                </>
              )}
            </div>
          )}
        </div>
      )}
      {rows.length ? (
        <div className="studio-settings-group">
          <ul data-slot="card" className="divide-y divide-border/50 overflow-hidden p-0">
            {rows.map((row) => {
              const restorable = canRestore(row)
              const deletable = canDelete(row)
              const selectable = restorable || deletable
              const isSelected = selectedSet.has(row.key)
              const restoringRow = busy?.kind === 'restore' && busy.key === row.key
              const deletingRow =
                (busy?.kind === 'delete' || busy?.kind === 'prepare-delete') &&
                busy.key === row.key &&
                deleteTargetKey !== row.key
              return (
                <li key={row.key} className="flex items-center gap-3 px-3 py-2.5">
                  <Checkbox
                    aria-label={`Select ${row.task.title}`}
                    checked={isSelected}
                    disabled={!!busy || !selectable}
                    onCheckedChange={() => toggleSelected(row.key)}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="break-words text-sm font-medium">{row.task.title}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {row.project}
                      {sources.length > 1 ? ` · ${row.source.name}` : ''}
                      {!row.source.connected ? uiText(' · Offline') : ''}
                      {row.task.archivedAt
                        ? ` · Archived ${new Date(row.task.archivedAt).toLocaleDateString()}`
                        : ''}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={!!busy || !restorable}
                      aria-label={`Restore ${row.task.title}`}
                      title={restoreTitle(row)}
                      onClick={() => void restore(row)}
                    >
                      {restoringRow ? 'Restoring…' : uiText('Restore')}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                      disabled={!!busy || !deletable}
                      aria-label={`Delete ${row.task.title}`}
                      title={deleteTitle(row)}
                      onClick={() => void requestDelete(row)}
                    >
                      <Trash2 aria-hidden="true" className="size-3.5" />
                      {deletingRow ? 'Deleting…' : uiText('Delete')}
                    </Button>
                  </div>
                </li>
              )
            })}
          </ul>
        </div>
      ) : (
        <div className="flex flex-col items-center gap-2 py-16 text-center">
          <Archive aria-hidden="true" className="size-6 text-muted-foreground" />
          <p className="text-sm">
            {query ? 'No archived threads match' : uiText('No archived threads')}
          </p>
          <p className="text-xs text-muted-foreground">
            {query.trim()
              ? 'Try another thread title, project or computer name.'
              : 'Archive a thread from its menu to keep your list focused.'}
          </p>
        </div>
      )}
      <Dialog
        open={!!deleteTarget}
        onOpenChange={(open) => {
          if (!open && !busy) {
            setDeleteTargetKey(null)
            setDialogError('')
          }
        }}
      >
        <DialogContent className="flex max-h-[85dvh] max-w-md flex-col overflow-hidden">
          <DialogTitle className="shrink-0">Delete thread?</DialogTitle>
          <DialogDescription className="shrink-0">
            “{deleteTarget?.task.title}” and its conversation will be permanently deleted.
          </DialogDescription>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain pr-1">
            {supportsWorktreeOverride ? (
              <label className="flex items-start gap-3 text-sm">
                <Checkbox
                  checked={removeWorktrees}
                  disabled={!!busy}
                  onCheckedChange={(checked) => setRemoveWorktrees(checked === true)}
                />
                <span>
                  Remove worktrees when this is their last thread
                  <span className="mt-1 block text-xs text-muted-foreground">
                    Only clean Dovo-created checkouts are removed. Branches, uncommitted changes and
                    worktrees linked to other threads are kept. Ignored local files in removed
                    checkouts are deleted.
                  </span>
                </span>
              </label>
            ) : (
              <p className="text-xs text-muted-foreground">
                Clean Dovo-created worktrees follow the computer’s cleanup setting. Branches and
                uncommitted changes are kept.
              </p>
            )}
            {dialogError && (
              <p role="alert" className="text-xs text-destructive">
                {dialogError}
              </p>
            )}
          </div>
          <div className="flex shrink-0 justify-end gap-2">
            <Button
              type="button"
              data-autofocus
              variant="outline"
              disabled={!!busy}
              onClick={() => {
                setDeleteTargetKey(null)
                setDialogError('')
              }}
            >
              {uiText('Cancel')}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={!!busy || !deleteTarget || !canDelete(deleteTarget)}
              onClick={() => {
                if (!deleteTarget) return
                void deleteRow(deleteTarget, {
                  overrideWorktrees: supportsWorktreeOverride ? removeWorktrees : undefined,
                  fromDialog: true,
                })
              }}
            >
              {busy?.kind === 'delete' ? 'Deleting…' : 'Delete thread'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      <Dialog
        open={bulkDeleteOpen && bulkDeletable.length > 0}
        onOpenChange={(open) => {
          if (!open && !busy) {
            setBulkDeleteOpen(false)
            setDialogError('')
          }
        }}
      >
        <DialogContent className="flex max-h-[85dvh] max-w-md flex-col overflow-hidden">
          <DialogTitle className="shrink-0">
            Delete {bulkDeletable.length} archived thread
            {bulkDeletable.length === 1 ? '' : 's'}?
          </DialogTitle>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain pr-1">
            <DialogDescription>
              {bulkDeletable.length === 1
                ? `“${bulkDeletable[0].task.title}” and its conversation will be permanently deleted.`
                : `${bulkDeletable.length} archived threads and their conversations will be permanently deleted.`}{' '}
              Clean Dovo-created worktrees follow each computer’s cleanup setting. Branches and
              uncommitted changes are kept.
            </DialogDescription>
            {dialogError && (
              <p role="alert" className="text-xs text-destructive">
                {dialogError}
              </p>
            )}
          </div>
          <div className="flex shrink-0 justify-end gap-2">
            <Button
              type="button"
              data-autofocus
              variant="outline"
              disabled={!!busy}
              onClick={() => {
                setBulkDeleteOpen(false)
                setDialogError('')
              }}
            >
              {uiText('Cancel')}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={!!busy || !bulkDeletable.length}
              onClick={() => void runBulk('delete', bulkDeletable)}
            >
              {busy?.kind === 'bulk-delete'
                ? 'Deleting…'
                : bulkDeletable.length === 1
                  ? 'Delete thread'
                  : 'Delete threads'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </SettingsPage>
  )
}
