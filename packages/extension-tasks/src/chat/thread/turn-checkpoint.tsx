import { useCheckoutBlocker } from '../../detail/checkout-blocker'
import { CheckpointDiff } from '../../files/saved-file-diff'
export { CheckpointDiff } from '../../files/saved-file-diff'
import { whitespaceOnlyFile } from '@dovo/studio-core'
import { SavedFilePreview } from '../../files/saved-file-preview'
import {
  checkpointFiles,
  pullFileKind,
  type FileKind,
  filePreviewLabel,
  sharedCheckoutCheckpointNotice,
} from '@dovo/protocol'
import { fileStats } from '../../files/presentation'
import {
  responses,
  useWorkspaceSelector,
  sameWorkspaceFields,
  useAppPreferences,
} from '@dovo/studio-core'
import { selectRequestConnection } from './workspace-selection'
import { useApplicationState } from '@dovo/studio-core/state'
import { useMemo } from 'react'
import { ChevronRight, Undo2 } from 'lucide-react'
import { useTurnDisclosure } from './turn-window'
import type { TaskTurn } from '@dovo/studio-core'
import {
  Button,
  ChangeSummary,
  ChangeTypeFilters,
  ChoicePicker,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  ErrorBoundary,
  FileBrowserTree,
} from '@dovo/studio-ui'
export function TurnCheckpoint({
  turn,
  taskId,
  taskRunning = false,
  checkoutId,
  projectName,
  restoreNotice,
}: {
  turn: TaskTurn
  taskId?: string
  taskRunning?: boolean
  checkoutId?: string
  projectName?: string
  restoreNotice?: string
}) {
  const { collapseChangedFiles, hideWhitespaceChanges } = useAppPreferences()
  const [expanded, setExpanded] = useTurnDisclosure(`checkpoint:${checkoutId ?? ''}:${turn.id}`)
  const showFiles = expanded ?? !collapseChangedFiles
  const [open, setOpen] = useApplicationState(false)
  const [selected, setSelected] = useApplicationState('')
  const [kind, setKind] = useApplicationState<FileKind | undefined>(undefined)
  const [restoring, setRestoring] = useApplicationState(false)
  const { recordBlocker, link: ownerLink } = useCheckoutBlocker()
  const [restoreError, setRestoreError] = useApplicationState('')
  const { request, connected } = useWorkspaceSelector(selectRequestConnection, sameWorkspaceFields)
  const canRetry = useWorkspaceSelector((store) => {
    const task = store.workspace.tasks.find((item) => item.id === taskId)
    return (
      task?.runPhase === 'finalizing' &&
      task.status !== 'running' &&
      task.turns?.at(-1)?.id === turn.id
    )
  })
  const files = useMemo(
    () =>
      turn.checkpoint
        ? checkpointFiles(turn.checkpoint).filter(
            (file) => !hideWhitespaceChanges || !whitespaceOnlyFile(file),
          )
        : [],
    [turn.checkpoint, hideWhitespaceChanges],
  )
  const filtered = useMemo(
    () => files.filter((file) => !kind || pullFileKind(file) === kind),
    [files, kind],
  )
  const stats = useMemo(
    () => files.filter((file) => !file.preview || file.preview.savedCheckpoint).map(fileStats),
    [files],
  )
  const breakdownFiles = useMemo(() => {
    const amounts = new Map(stats.map((stat) => [stat.path, stat]))
    return files.map((file) => ({ ...file, ...amounts.get(file.path) }))
  }, [files, stats])
  const treeFiles = useMemo(() => {
    const amounts = new Map(stats.map((stat) => [stat.path, stat]))
    return filtered.map((file) => ({
      changeKind: pullFileKind(file),
      path: file.path,
      additions: amounts.get(file.path)?.additions,
      deletions: amounts.get(file.path)?.deletions,
      label: file.preview && !file.preview.savedCheckpoint ? filePreviewLabel(file) : undefined,
    }))
  }, [filtered, stats])
  const checkpoint = turn.checkpoint
  if (!checkpoint) return null
  const restoreBlock =
    restoreNotice ?? (checkpoint.sharedCheckout ? sharedCheckoutCheckpointNotice : undefined)
  const undone = !!checkpoint.undone && !checkpoint.restorePending
  const file = filtered.find((entry) => entry.path === selected) ?? filtered[0]
  const count = files.length
  const title = checkpoint.restorePending
    ? 'Undo recovery pending'
    : undone
      ? 'Changes undone'
      : checkpoint.error
        ? 'Checkpoint incomplete'
        : `${count} ${count === 1 ? 'file' : 'files'} changed`
  // Show checkpoint controls only once the turn has a result to inspect.
  const linked = checkpoint.linked ?? []
  if (
    !linked.length &&
    ((!checkpoint.after && !checkpoint.error) || (!count && checkpoint.after && !checkpoint.error))
  )
    return null
  return (
    <div className="mt-2 w-full text-xs text-muted-foreground">
      {linked.length > 0 && (
        <details className="mb-1">
          <summary className="cursor-pointer">
            Checkpoint coverage ·{' '}
            {linked.filter((link) => link.after && !link.error).length +
              Number(
                !!checkpoint.after && (!checkpoint.error || linked.some((link) => link.error)),
              )}{' '}
            of {linked.length + Number(!!checkpoint.before)} saved
          </summary>
          {checkpoint.before && (
            <p>
              {projectName || 'Primary checkout'} ·{' '}
              {checkpoint.after && linked.some((link) => link.error)
                ? 'Saved'
                : checkpoint.error || (checkpoint.after ? 'Saved' : 'Unavailable')}
            </p>
          )}
          {linked.map((link) => (
            <p key={link.checkoutId}>
              {link.repositoryName || link.repositoryId} ·{' '}
              {link.error ||
                (link.after
                  ? 'Saved · ' + checkpointFiles(link).length + ' changed files'
                  : 'Unavailable')}
            </p>
          ))}
          {canRetry && taskId && linked.some((link) => link.error) && (
            <Button
              disabled={!connected || taskRunning || restoring}
              size="sm"
              variant="outline"
              onClick={() => {
                setRestoreError('')
                setRestoring(true)
                void request('/api/tasks/run', { id: taskId, saveOnly: true }, responses.ok)
                  .catch((error) => setRestoreError(String(error)))
                  .finally(() => setRestoring(false))
              }}
            >
              Retry saving changes
            </Button>
          )}
          {restoreError && !open && <p role="alert">{restoreError}</p>}
        </details>
      )}
      <ChangeSummary
        files={breakdownFiles}
        expanded={showFiles}
        onExpandedChange={setExpanded}
        value={kind}
        onChange={setKind}
        title={projectName ? `${projectName} · ${title}` : title}
        actions={
          (!!count || checkpoint.error) && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 gap-1 rounded-lg px-2.5 text-xs font-medium text-ink-primary hover:bg-control-hover"
              onClick={() => setOpen(true)}
            >
              Open diff <ChevronRight className="size-3.5 text-ink-tertiary" />
            </Button>
          )
        }
      >
        {!!count && (
          <div className="studio-change-file-tree">
            <FileBrowserTree
              files={treeFiles}
              selected={selected}
              defaultExpandedDepth={0}
              showChangeBars
              onSelect={(path) => {
                setSelected(path)
                setOpen(true)
              }}
            />
          </div>
        )}
        {checkpoint.error && (
          <p role="alert" className="px-3 pb-2 text-xs text-destructive">
            {checkpoint.error}
          </p>
        )}
        {checkpoint.sharedCheckout && (
          <p className="px-3 pb-2 text-xs">{sharedCheckoutCheckpointNotice}</p>
        )}
      </ChangeSummary>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex h-[85dvh] max-w-7xl flex-col gap-0 overflow-hidden p-0">
          <div className="shrink-0 space-y-1 border-b px-4 py-3 pr-12">
            <DialogTitle className="text-sm">
              Turn checkpoint · {count} {count === 1 ? 'file' : 'files'}
            </DialogTitle>
            <DialogDescription className="text-xs">
              {restoreBlock ??
                'File changes captured during this turn, including edits made outside the agent. Reverting a file does not change the conversation.'}
            </DialogDescription>
          </div>
          <ChangeTypeFilters
            files={breakdownFiles}
            weightBy="lines"
            value={kind}
            onChange={setKind}
          />
          {checkpoint.error && (
            <p role="alert" className="text-xs text-destructive">
              {checkpoint.error}
            </p>
          )}
          {file && taskId && !restoreBlock && (
            <div className="flex shrink-0 flex-wrap items-center gap-2 border-b px-3 py-2 text-xs">
              <Button
                size="sm"
                variant="outline"
                className="h-7 gap-1 text-xs"
                disabled={!connected || taskRunning || restoring || undone}
                title={
                  undone
                    ? 'This turn is already undone'
                    : 'Only this file goes back to how it was before this turn. The current file is saved first.'
                }
                onClick={() => {
                  setRestoring(true)
                  setRestoreError('')
                  recordBlocker()
                  void request(
                    '/api/tasks/file/restore',
                    { id: taskId, path: file.path, turnId: turn.id, checkoutId },
                    responses.ok,
                  )
                    .then(() => setRestoreError(`Reverted ${file.path}.`))
                    .catch((cause: unknown) => {
                      recordBlocker(cause)
                      setRestoreError(cause instanceof Error ? cause.message : String(cause))
                    })
                    .finally(() => setRestoring(false))
                }}
              >
                <Undo2 className="size-3" /> Revert this file
              </Button>
              {restoreError && (
                <span className="text-muted-foreground">
                  {restoreError} {ownerLink}
                </span>
              )}
            </div>
          )}
          <div className="shrink-0 border-b px-3 py-2 md:hidden">
            {file && (
              <ChoicePicker
                aria-label="Checkpoint file"
                value={file.path}
                onValueChange={setSelected}
              >
                {filtered.map((entry) => (
                  <option key={entry.path} value={entry.path}>
                    {entry.path}
                  </option>
                ))}
              </ChoicePicker>
            )}
          </div>
          <div className="flex min-h-0 min-w-0 flex-1">
            <aside
              aria-label="Checkpoint files"
              className="hidden min-h-0 w-60 shrink-0 overflow-y-auto border-r bg-muted/10 p-2 md:block"
            >
              <FileBrowserTree
                files={treeFiles}
                selected={file?.path}
                onSelect={setSelected}
                defaultExpandedDepth={1}
              />
            </aside>
            <div className="min-h-0 min-w-0 flex-1 overflow-hidden">
              {file ? (
                <ErrorBoundary key={file.path}>
                  {file.preview ? (
                    <div className="flex h-full min-h-0 flex-col overflow-hidden">
                      <SavedFilePreview
                        key={file.path}
                        file={file}
                        taskId={taskId}
                        turnId={turn.id}
                        checkoutId={checkoutId}
                      />
                    </div>
                  ) : (
                    <CheckpointDiff key={file.path} file={file} />
                  )}
                </ErrorBoundary>
              ) : (
                <p className="p-4 text-xs text-muted-foreground">No changed files.</p>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
