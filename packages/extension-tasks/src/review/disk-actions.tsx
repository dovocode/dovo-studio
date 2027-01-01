import { useCheckoutBlocker } from '../detail/checkout-blocker'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useApplicationState } from '@dovo/studio-core/state'
import { useMemo } from 'react'
import {
  analyzeBlastRadius,
  buildSessionBriefMarkdown,
  buildSingleHunkPatch,
  buildUnifiedHunksFromTexts,
  detectFileCollisions,
  discardUnifiedHunk,
  hunkStageResponseSchema,
  type UnifiedDiffHunk,
} from '@dovo/protocol'
import {
  responses,
  updateTask,
  useConfirmation,
  useWorkspace,
  type ChangedFile,
  type Task,
} from '@dovo/studio-core'
import { Button } from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import { errorText } from '../error-text'
export function DiskActions({ task, file }: { task: Task; file: ChangedFile }) {
  const uiText = useInterfaceText()

  const { connected, request, setWorkspace, workspace, snapshot } = useWorkspace(),
    [error, setError] = useApplicationState(''),
    [busy, setBusy] = useApplicationState(false),
    [showHunks, setShowHunks] = useApplicationState(false),
    [copiedBrief, setCopiedBrief] = useApplicationState(false),
    [hunkStatus, setHunkStatus] = useApplicationState('')
  const confirm = useConfirmation(`${task.id}:${file.path}`)
  const fileName = file.path.slice(file.path.lastIndexOf('/') + 1)
  const { recordBlocker, link: ownerLink } = useCheckoutBlocker()
  const begin = () => {
    setBusy(true)
    setError('')
    recordBlocker()
  }
  const canStageHunks = snapshot?.hunkStagingSupported === true
  const stageOrUnstageHunk = (hunk: UnifiedDiffHunk, mode: 'stage' | 'unstage') => {
    const patch = buildSingleHunkPatch({
      path: file.path,
      oldStart: hunk.oldStart,
      oldLines: hunk.oldLines,
      newStart: hunk.newStart,
      newLines: hunk.newLines,
      lines: hunk.lines,
    })
    begin()
    setHunkStatus('')
    void request(
      mode === 'stage' ? '/api/tasks/hunk/stage' : '/api/tasks/hunk/unstage',
      { id: task.id, path: file.path, patch, mode },
      hunkStageResponseSchema,
    )
      .then((res) => {
        setHunkStatus(
          mode === 'stage'
            ? `Staged hunk #${hunk.index + 1} (${res.stagedFiles} staged file${res.stagedFiles === 1 ? '' : 's'})`
            : `Unstaged hunk #${hunk.index + 1} (${res.stagedFiles} staged file${res.stagedFiles === 1 ? '' : 's'})`,
        )
      })
      .catch((cause) => setError(errorText(cause)))
      .finally(() => setBusy(false))
  }
  const hunks = useMemo(
    () => buildUnifiedHunksFromTexts(file.before, file.after),
    [file.before, file.after],
  )
  const collisions = useMemo(
    () => detectFileCollisions(task.id, workspace.tasks).filter((c) => c.path === file.path),
    [task.id, workspace.tasks, file.path],
  )
  const blast = useMemo(() => analyzeBlastRadius(task.files.map((f) => f.path)), [task.files])
  const discardHunk = async (hunk: UnifiedDiffHunk) => {
    const nextContents = discardUnifiedHunk(file.after, hunk)
    if (nextContents === null) {
      setError(
        'Could not match this hunk against the current file contents. Reload disk changes first.',
      )
      return
    }
    const accepted = await confirm({
      title: uiText('Discard hunk #{value0} in {value1}?', {
        value0: hunk.index + 1,
        value1: fileName,
      }),
      description: uiText(
        'This rewrites the file on disk. Dovo does not save a copy, so you can only get these lines back if you committed or stashed them.',
      ),
      details: hunk.lines.join('\n'),
      confirmLabel: uiText('Discard hunk'),
      destructive: true,
    })
    if (!accepted) return
    begin()
    void request(
      '/api/scm/apply',
      {
        repositoryId: task.repositoryId,
        taskId: task.id,
        path: file.path,
        expected: file.diskContents ?? file.after,
        contents: nextContents,
      },
      responses.ok,
    )
      .then(() =>
        request(
          '/api/scm/changes',
          {
            repositoryId: task.repositoryId,
            taskId: task.id,
            includeFiles: false,
          },
          responses.changesRefresh,
        ),
      )
      .catch((cause) => setError(errorText(cause)))
      .finally(() => setBusy(false))
  }
  const discard = async () => {
    const accepted = await confirm({
      title: uiText('Discard changes to {value0}?', { value0: file.path }),
      description: uiText(
        'This returns the file to the last commit. Dovo saves the current files in a Git ref first and names it in this thread.',
      ),
      confirmLabel: uiText('Discard file changes'),
      destructive: true,
    })
    if (!accepted) return
    begin()
    void request('/api/tasks/file/restore', { id: task.id, path: file.path }, responses.ok)
      .catch((error) => {
        recordBlocker(error)
        setError(errorText(error))
      })
      .finally(() => setBusy(false))
  }
  const apply = () => {
    begin()
    void request(
      '/api/scm/apply',
      {
        repositoryId: task.repositoryId,
        taskId: task.id,
        path: file.path,
        expected: file.diskContents ?? file.after,
        contents: file.after,
      },
      responses.ok,
    )
      .then(() =>
        setWorkspace((w) =>
          updateTask(w, task.id, (t) => ({
            ...t,
            files: t.files.map((f) =>
              f.path === file.path
                ? {
                    ...f,
                    diskContents: f.after,
                  }
                : f,
            ),
          })),
        ),
      )
      .catch((error) => setError(errorText(error)))
      .finally(() => setBusy(false))
  }
  return (
    <div className="space-y-1 border-b px-3 py-2">
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          className="h-6 text-micro"
          disabled={!connected || task.example || busy || file.diskContents === file.after}
          onClick={apply}
        >
          Apply saved draft to disk
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="h-6 text-micro"
          disabled={!connected || task.example || busy}
          onClick={() => {
            begin()
            void request(
              '/api/scm/changes',
              {
                repositoryId: task.repositoryId,
                taskId: task.id,
                includeFiles: false,
              },
              responses.changesRefresh,
            )
              .catch((error) => setError(errorText(error)))
              .finally(() => setBusy(false))
          }}
        >
          Reload disk changes
        </Button>
        {hunks.length > 0 && (
          <Button
            size="sm"
            variant="ghost"
            className="h-6 text-micro"
            disabled={!connected || task.example || busy || task.status === 'running'}
            onClick={() => setShowHunks((current) => !current)}
          >
            {showHunks
              ? uiText('Hide hunks')
              : uiText('Hunks ({value0})', { value0: hunks.length })}
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          className="h-6 text-micro"
          onClick={() => {
            void copyTextToClipboard(buildSessionBriefMarkdown(task))
              .then(() => {
                setCopiedBrief(true)
                setTimeout(() => setCopiedBrief(false), 1800)
              })
              .catch((cause) => setError(errorText(cause)))
          }}
        >
          {copiedBrief ? uiText('Brief copied') : uiText('Copy PR brief')}
        </Button>
        {blast.risk !== 'low' && (
          <span
            className={`inline-flex h-6 items-center rounded-full px-2 text-micro font-medium ${
              blast.risk === 'high'
                ? 'bg-destructive/15 text-destructive'
                : 'bg-status-warning/15 text-status-warning'
            }`}
          >
            {blast.risk === 'high' ? uiText('High blast radius') : uiText('Medium blast radius')}
          </span>
        )}
        {collisions.length > 0 && (
          <span className="inline-flex h-6 items-center rounded-full bg-status-warning/15 px-2 text-micro font-medium text-status-warning">
            {uiText('Also edited in: {value0}', { value0: collisions[0]!.otherTitle })}
          </span>
        )}
        <Button
          size="sm"
          variant="ghost"
          className="h-6 text-micro"
          title={uiText(
            'Goes back to the last commit. Getting the changes back takes a Git command.',
          )}
          disabled={!connected || task.example || busy || task.status === 'running'}
          onClick={() => void discard()}
        >
          Discard file changes
        </Button>
      </div>
      {showHunks && hunks.length > 0 && (
        <div className="space-y-1 pt-1">
          <div className="flex flex-wrap gap-1.5">
            {hunks.map((hunk) => (
              <div
                key={hunk.index}
                className="inline-flex items-center gap-1 rounded border border-border/70 bg-muted/20 px-1.5 py-0.5"
              >
                <span className="text-micro text-muted-foreground">
                  #{hunk.index + 1} (L{hunk.newStart})
                </span>
                {canStageHunks && (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-6 px-1.5 text-micro"
                      disabled={!connected || task.example || busy || task.status === 'running'}
                      onClick={() => stageOrUnstageHunk(hunk, 'stage')}
                    >
                      Stage
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-6 px-1.5 text-micro"
                      disabled={!connected || task.example || busy || task.status === 'running'}
                      onClick={() => stageOrUnstageHunk(hunk, 'unstage')}
                    >
                      Unstage
                    </Button>
                  </>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-6 px-1.5 text-micro text-destructive"
                  disabled={!connected || task.example || busy || task.status === 'running'}
                  aria-label={uiText('Discard hunk #{value0}', { value0: hunk.index + 1 })}
                  onClick={() => void discardHunk(hunk)}
                >
                  {uiText('Discard')}
                </Button>
              </div>
            ))}
          </div>
          {hunkStatus && (
            <p role="status" className="text-micro text-muted-foreground">
              {hunkStatus}
            </p>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-micro text-destructive">
          {error} {ownerLink}
        </p>
      )}
    </div>
  )
}
